import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeFrame, FrameDecoder } from "../src/nm-codec.js";
import { encodeLine, LineDecoder } from "../src/line-codec.js";
import { sockPathFor, endpointFileFor, basePortFor } from "../src/endpoint.js";

const ROOT = path.dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const HOST_JS = path.join(ROOT, "bin", "native-host.js");

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, timeoutMs = 5000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timeout");
    await delay(20);
  }
}

// push된 항목을 next()로 순서대로 await하는 메시지 큐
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

// name-모드로 호스트 spawn: TAB_SHOT_DIR만 주고 TAB_SHOT_SOCK는 주지 않는다.
// hello 프레임을 stdin으로 보내 프로필 이름을 알린다.
async function startNamedHost(name, dirOverride) {
  // prod은 모든 프로필이 단일 ~/.tab-shot을 공유한다. 격리 테스트는 dirOverride로 같은 dir을 넘겨
  // slug 기반 소켓 분리를 실제 조건으로 검증한다(dir이 다르면 격리가 dir로 공짜 보장돼 slug을 안 탐).
  const dir = dirOverride || fs.mkdtempSync(path.join(os.tmpdir(), "tabshot-ep-"));
  const ownsDir = !dirOverride;
  const child = spawn(process.execPath, [HOST_JS], {
    env: {
      ...process.env,
      TAB_SHOT_DIR: dir,
      TAB_SHOT_PING_MS: "999999",
      TAB_SHOT_SOCK: "", // 명시적으로 name-모드 강제(하위호환 고정경로 해치 비활성)
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const extQ = queue();
  const dec = new FrameDecoder();
  child.stdout.on("data", (c) => dec.push(c).forEach((m) => extQ.push(m)));
  const sendExt = (obj) => child.stdin.write(encodeFrame(obj));

  const sock = sockPathFor(dir, name);
  const epFile = endpointFileFor(dir, name);

  // 확장 hello로 프로필 이름 통보 → 호스트가 그 이름에서 유도한 소켓/포트를 바인드
  sendExt({ __tabshot: "hello", profile: name });

  // 종료를 기다리지 않으면 다음 테스트가 아직 점유된 포트를 만난다.
  const exited = new Promise((res) => child.once("exit", res));
  const cleanup = async () => {
    child.kill("SIGKILL");
    await exited;
    try {
      if (ownsDir) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* 무시 */
    }
  };
  return { child, dir, sock, epFile, extQ, sendExt, cleanup };
}

function readEndpoint(epFile) {
  return JSON.parse(fs.readFileSync(epFile, "utf8"));
}

// 소켓에 붙는 MCP 클라이언트 흉내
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

// 행위 1: hello 프로필 이름에서 유도한 sockPathFor 경로에 소켓 파일이 생긴다
test("hello 시 sockPathFor 경로에 소켓 파일이 생성된다", async () => {
  const h = await startNamedHost("dev@example.com");
  try {
    await waitFor(() => fs.existsSync(h.sock));
    assert.ok(fs.existsSync(h.sock), "소켓 파일 존재");
  } finally {
    await h.cleanup();
  }
});

// 행위 2: endpoint 파일 내용의 sock/tcpPort
test("endpoint 파일에 실제 바인드한 sock(=열린 경로)·tcpPort(숫자)를 광고한다", async () => {
  const h = await startNamedHost("dev@example.com");
  try {
    await waitFor(() => fs.existsSync(h.epFile));
    const ep = readEndpoint(h.epFile);
    assert.equal(ep.sock, h.sock, "sock은 1에서 연 소켓 경로와 같다");
    assert.equal(typeof ep.tcpPort, "number", "tcpPort는 숫자");
  } finally {
    await h.cleanup();
  }
});

// 행위 3: 소켓 왕복 — 명령→(확장 리맵)→응답이 원래 id로
test("광고된 소켓에 붙어 명령→응답 왕복이 된다", async () => {
  const h = await startNamedHost("dev@example.com");
  try {
    await waitFor(() => fs.existsSync(h.sock));
    await delay(80); // listen 콜백 여유
    const c = mcpClient(h.sock);
    await c.ready;
    c.send({ id: 55, cmd: "list_tabs" });

    const toExt = await h.extQ.next();
    assert.equal(toExt.cmd, "list_tabs");
    assert.notEqual(toExt.id, 55, "전역 id로 리맵돼 확장에 전달");

    h.sendExt({ id: toExt.id, ok: true, result: [{ id: 3, title: "t" }] });
    const resp = await c.next();
    assert.deepEqual(resp, { id: 55, ok: true, result: [{ id: 3, title: "t" }] });
  } finally {
    await h.cleanup();
  }
});

// 행위 4 (B의 핵심): 두 프로필 격리 — 서로 다른 소켓·tcpPort
test("서로 다른 프로필로 띄운 두 호스트는 sock·tcpPort가 서로 다르다", async () => {
  // prod처럼 단일 공유 dir에서 두 프로필을 띄운다 → 격리가 dir이 아니라 slug/포트에서 나와야 함.
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "tabshot-shared-"));
  const a = await startNamedHost("dev@example.com", shared);
  const b = await startNamedHost("bot@example.com", shared);
  try {
    await waitFor(() => fs.existsSync(a.epFile) && fs.existsSync(b.epFile));
    const epa = readEndpoint(a.epFile);
    const epb = readEndpoint(b.epFile);
    assert.notEqual(epa.sock, epb.sock, "두 프로필의 소켓 경로가 다르다");
    assert.notEqual(epa.tcpPort, epb.tcpPort, "두 프로필의 tcpPort가 다르다");
  } finally {
    await a.cleanup();
    await b.cleanup();
    try {
      fs.rmSync(shared, { recursive: true, force: true });
    } catch {
      /* 무시 */
    }
  }
});

// 행위 C: 살아있는 소켓은 뺏지 않는다(live-guard)
// 같은 프로필 이름·같은 공유 dir에서 호스트 두 개를 순차로 띄운다.
// 첫 호스트가 소켓을 열고 endpoint를 쓴 뒤, 둘째를 띄워도 endpoint의 pid가 여전히 첫 호스트 것이고
// 첫 소켓은 계속 정상 왕복돼야 한다(둘째가 살아있는 소켓을 뺏지 않음).
test("같은 프로필 둘째 호스트는 살아있는 첫 소켓을 뺏지 않는다(pid 유지·왕복 정상)", async () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "tabshot-liveguard-"));
  const name = "dev@example.com";
  const first = await startNamedHost(name, shared);
  let second;
  try {
    // 첫 호스트가 소켓·endpoint를 세우고 pid를 광고할 때까지 대기
    await waitFor(() => fs.existsSync(first.sock) && fs.existsSync(first.epFile));
    await delay(80); // listen 콜백 여유
    const epFirst = readEndpoint(first.epFile);
    assert.equal(epFirst.pid, first.child.pid, "endpoint pid는 첫 호스트의 pid");

    // 둘째 호스트를 같은 이름·같은 dir로 띄운다
    second = await startNamedHost(name, shared);
    // 둘째가 처리를 시도할 시간을 준다(덮어쓰기가 일어난다면 이 사이에 발생)
    await delay(300);

    // endpoint pid가 여전히 첫 호스트 것 — 둘째가 덮어쓰지 않았다
    const epAfter = readEndpoint(first.epFile);
    assert.equal(
      epAfter.pid,
      first.child.pid,
      "endpoint pid가 여전히 첫 호스트의 pid(둘째가 덮어쓰지 않음)",
    );
    assert.notEqual(
      epAfter.pid,
      second.child.pid,
      "endpoint pid는 둘째 호스트의 pid가 아니다",
    );

    // 첫 호스트의 소켓이 계속 정상 왕복된다
    const c = mcpClient(epAfter.sock);
    await c.ready;
    c.send({ id: 71, cmd: "list_tabs" });
    const toExt = await first.extQ.next();
    assert.equal(toExt.cmd, "list_tabs", "첫 호스트가 명령을 확장으로 전달");
    first.sendExt({ id: toExt.id, ok: true, result: [{ id: 9, title: "z" }] });
    const resp = await c.next();
    assert.deepEqual(resp, {
      id: 71,
      ok: true,
      result: [{ id: 9, title: "z" }],
    });
    c.socket.destroy();
  } finally {
    await first.cleanup();
    if (second) await second.cleanup();
    try {
      fs.rmSync(shared, { recursive: true, force: true });
    } catch {
      /* 무시 */
    }
  }
});

// 행위 D: TCP 기준 포트가 점유돼 있으면 위로 probe한다
// basePortFor(name)을 다른 리스너로 미리 점유해 둔 상태로 그 이름의 호스트를 띄우면,
// 호스트는 기준 포트가 아니라 그보다 위쪽 포트에 바인드하고 endpoint의 tcpPort로 그 실제 포트를 광고한다.
// Unix 소켓은 여전히 정상 왕복.
test("기준 포트가 점유되면 위쪽 포트로 probe해 tcpPort를 광고한다(소켓 왕복 정상)", async () => {
  const name = "dev@example.com";
  const base = basePortFor(name);

  // 기준 포트를 미리 점유
  const blocker = net.createServer();
  await new Promise((res, rej) => {
    blocker.once("error", rej);
    blocker.listen(base, "127.0.0.1", res);
  });

  const h = await startNamedHost(name);
  try {
    await waitFor(() => fs.existsSync(h.epFile) && fs.existsSync(h.sock));
    const ep = readEndpoint(h.epFile);
    assert.equal(typeof ep.tcpPort, "number", "tcpPort는 숫자");
    assert.notEqual(
      ep.tcpPort,
      base,
      "점유된 기준 포트가 아니라 다른(더 높은) 포트를 광고",
    );
    assert.ok(ep.tcpPort > base, `광고 포트 ${ep.tcpPort}가 기준 ${base}보다 위`);

    // Unix 소켓 왕복은 여전히 정상
    await delay(80);
    const c = mcpClient(h.sock);
    await c.ready;
    c.send({ id: 88, cmd: "list_tabs" });
    const toExt = await h.extQ.next();
    assert.equal(toExt.cmd, "list_tabs");
    h.sendExt({ id: toExt.id, ok: true, result: [] });
    const resp = await c.next();
    assert.deepEqual(resp, { id: 88, ok: true, result: [] });
    c.socket.destroy();
  } finally {
    await h.cleanup();
    await new Promise((res) => blocker.close(res));
  }
});
