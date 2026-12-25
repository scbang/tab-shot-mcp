import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeFrame, FrameDecoder } from "../src/nm-codec.js";
import { encodeLine, LineDecoder } from "../src/line-codec.js";

const ROOT = path.dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const HOST_JS = path.join(ROOT, "bin", "native-host.js");
let seq = 0;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, timeoutMs = 3000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timeout");
    await delay(20);
  }
}

// 메시지 큐 — push된 항목을 next()로 순서대로 await
function queue() {
  const items = [];
  const waiters = [];
  return {
    push: (m) => (waiters.length ? waiters.shift()(m) : items.push(m)),
    next: () =>
      items.length
        ? Promise.resolve(items.shift())
        : new Promise((res) => waiters.push(res)),
  };
}

// native-host를 spawn하고, 테스트가 "확장"(child stdin/stdout) 역할을 하도록 배선
async function startHost(extraEnv = {}) {
  const sock = path.join(ROOT, "test", `ts-${process.pid}-${seq++}.sock`);
  try {
    fs.unlinkSync(sock);
  } catch {
    /* 없으면 무시 */
  }
  const child = spawn(process.execPath, [HOST_JS], {
    env: { ...process.env, TAB_SHOT_SOCK: sock, TAB_SHOT_PING_MS: "999999", ...extraEnv },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const extQ = queue();
  const dec = new FrameDecoder();
  child.stdout.on("data", (c) => dec.push(c).forEach((m) => extQ.push(m)));
  const sendExt = (obj) => child.stdin.write(encodeFrame(obj));

  await waitFor(() => fs.existsSync(sock));
  await delay(80); // listen 콜백 여유

  const cleanup = () => {
    try {
      child.kill("SIGKILL");
    } catch {
      /* 무시 */
    }
    try {
      fs.unlinkSync(sock);
    } catch {
      /* 무시 */
    }
  };
  return { child, sock, extQ, sendExt, cleanup };
}

// MCP 클라이언트(unix 소켓) 흉내
function mcpClient(sock) {
  const s = net.connect(sock);
  const q = queue();
  const dec = new LineDecoder();
  s.on("data", (c) => dec.push(c).forEach((m) => q.push(m)));
  return {
    socket: s,
    send: (obj) => s.write(encodeLine(obj)),
    next: q.next,
    ready: new Promise((res, rej) => {
      s.once("connect", res);
      s.once("error", rej);
    }),
  };
}

// MCP 클라이언트(TCP) 흉내 — unix 대신 127.0.0.1:port로 붙는다(VM 컨테이너 경로 검증).
function tcpClient(port) {
  const s = net.connect({ host: "127.0.0.1", port });
  const q = queue();
  const dec = new LineDecoder();
  s.on("data", (c) => dec.push(c).forEach((m) => q.push(m)));
  return {
    socket: s,
    send: (obj) => s.write(encodeLine(obj)),
    next: q.next,
    ready: new Promise((res, rej) => {
      s.once("connect", res);
      s.once("error", rej);
    }),
  };
}

test("TCP 채널: 컨테이너 클라가 127.0.0.1:port로 붙어 명령→응답 왕복", async () => {
  // 고유 포트로 클래시 회피. 호스트가 unix+TCP 동시 listen하므로 TCP로도 동일 relay에 닿아야.
  const tcpPort = 17900 + (seq % 50);
  const h = await startHost({ TAB_SHOT_TCP_PORT: String(tcpPort) });
  try {
    const c = tcpClient(tcpPort);
    await c.ready;
    c.send({ id: 7, cmd: "list_tabs" });

    const toExt = await h.extQ.next();
    assert.equal(toExt.cmd, "list_tabs");
    assert.notEqual(toExt.id, 7, "글로벌 id로 리맵");

    h.sendExt({ id: toExt.id, ok: true, result: [{ id: 9, title: "tcp" }] });
    const resp = await c.next();
    assert.deepEqual(resp, { id: 7, ok: true, result: [{ id: 9, title: "tcp" }] });
  } finally {
    h.cleanup();
  }
});

test("end-to-end: 클라 명령 → 호스트 → (확장) → 응답이 원래 id로 클라에", async () => {
  const h = await startHost();
  try {
    const c = mcpClient(h.sock);
    await c.ready;
    c.send({ id: 42, cmd: "list_tabs" });

    const toExt = await h.extQ.next();
    assert.equal(toExt.cmd, "list_tabs");
    assert.notEqual(toExt.id, 42, "글로벌 id로 리맵돼 확장에 전달");

    h.sendExt({ id: toExt.id, ok: true, result: [{ id: 1, title: "t" }] });
    const resp = await c.next();
    assert.deepEqual(resp, { id: 42, ok: true, result: [{ id: 1, title: "t" }] });
  } finally {
    h.cleanup();
  }
});

test("멀티 클라이언트 id 격리 — 같은 id여도 올바른 클라로 라우팅", async () => {
  const h = await startHost();
  try {
    const a = mcpClient(h.sock);
    const b = mcpClient(h.sock);
    await Promise.all([a.ready, b.ready]);
    a.send({ id: 1, cmd: "capture" });
    const e1 = await h.extQ.next();
    b.send({ id: 1, cmd: "list_tabs" });
    const e2 = await h.extQ.next();

    // 순서 뒤집어 응답
    h.sendExt({ id: e2.id, ok: true, result: "B" });
    h.sendExt({ id: e1.id, ok: true, result: "A" });

    const [rb, ra] = [await b.next(), await a.next()];
    assert.deepEqual(ra, { id: 1, ok: true, result: "A" });
    assert.deepEqual(rb, { id: 1, ok: true, result: "B" });
  } finally {
    h.cleanup();
  }
});

test("호스트는 stdin(확장 포트) EOF 시 종료하고 소켓을 정리한다", async () => {
  const h = await startHost();
  const exited = new Promise((res) => h.child.once("exit", res));
  h.child.stdin.end(); // 확장 포트 닫힘 시뮬레이션 → Chrome이 stdin EOF 주는 것과 동치
  await exited;
  assert.equal(fs.existsSync(h.sock), false, "종료 시 소켓 파일 unlink");
  h.cleanup();
});

test("주기 ping이 확장으로 나간다(SW keepalive)", async () => {
  const h = await startHost({ TAB_SHOT_PING_MS: "60" });
  try {
    let got = null;
    for (let i = 0; i < 20 && !got; i++) {
      const m = await h.extQ.next();
      if (m.__tabshot === "ping") got = m;
    }
    assert.ok(got, "ping 프레임 수신");
  } finally {
    h.cleanup();
  }
});
