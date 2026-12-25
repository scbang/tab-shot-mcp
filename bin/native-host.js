#!/usr/bin/env node
// Chrome이 확장의 connectNative()로 spawn하는 네이티브 메시징 호스트(stdio).
// 역할: 확장(stdin/stdout, 네이티브 프레임) ↔ 여러 MCP 서버(Unix 소켓/TCP, 개행 JSON)를 중계.
// 수명은 Chrome이 관리 — 확장 포트가 닫히면(SW 종료/Chrome 종료) stdin EOF → 여기서 종료.
//
// 바인딩 모델(Architecture B): 프로필마다 확장 SW가 이 호스트를 각각 spawn하는데, 예전엔 전부 단일
// 소켓을 두고 경쟁해 승자가 arbitrary했다. 이제 확장이 hello로 자기 프로필 이름을 알리면 그 이름에서
// 유도한 **고유** 엔드포인트(Unix 소켓 + TCP 포트)를 바인드하고, 실제 바인드한 소켓/포트를 endpoint
// 파일에 광고한다. 클라이언트는 TAB_SHOT_PROFILE로 어느 프로필에 붙을지 고른다.
//
// ⚠️ stdout은 네이티브 메시징 프레임 전용. 로그를 stdout에 쓰면 프레임이 깨진다 → 전부 stderr.

import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { encodeFrame, FrameDecoder } from "../src/nm-codec.js";
import { encodeLine, LineDecoder } from "../src/line-codec.js";
import { Relay } from "../src/relay.js";
import {
  tabShotDir,
  sockPathFor,
  endpointFileFor,
  basePortFor,
} from "../src/endpoint.js";

const TCP_BIND = process.env.TAB_SHOT_TCP_BIND || "127.0.0.1";
// SW 유휴 종료(>=30s) 전에 ping → 연결 포트 + 호스트 생존 유지. 테스트는 env로 단축.
const PING_MS = Number.parseInt(process.env.TAB_SHOT_PING_MS ?? "", 10) || 25000;
// TCP 포트가 이미 쓰이면 위로 probe하는 최대 횟수.
const TCP_PROBE_MAX = 20;

const log = (m) => process.stderr.write(`[tab-shot-host] ${m}\n`);
const relay = new Relay();

// 현재 바인드 상태(첫 hello에서만 세팅). 재바인드 없음.
let bound = false;
let sockServer = null;
let tcpServer = null;
let boundSockPath = null;
let boundEndpointFile = null; // name 모드일 때만 — shutdown에서 정리

// ── 확장 방향(stdin/stdout) ──
relay.attachExtension((obj) => process.stdout.write(encodeFrame(obj)));
const extDecoder = new FrameDecoder();
process.stdin.on("data", (chunk) => {
  for (const msg of extDecoder.push(chunk)) {
    if (msg && msg.__tabshot === "pong") continue; // keepalive 응답은 흘림
    if (msg && msg.__tabshot === "hello") {
      onHello(msg.profile || "");
      continue;
    }
    relay.fromExtension(msg);
  }
});

// ── MCP 클라이언트 방향(Unix 소켓 + TCP) ──
// 클라 1개 연결당 relay에 등록/해제 + 개행 JSON 프레이밍. transport(unix/tcp) 무관 동일.
function handleClient(socket) {
  const key = Symbol("client");
  const dec = new LineDecoder();
  relay.addClient(key, (obj) => {
    try {
      socket.write(encodeLine(obj));
    } catch {
      // 소켓이 닫혔으면 무시 — close 핸들러가 정리
    }
  });
  socket.on("data", (chunk) => {
    for (const msg of dec.push(chunk)) relay.fromClient(key, msg);
  });
  socket.on("close", () => relay.removeClient(key));
  socket.on("error", () => relay.removeClient(key));
}

function startSocketServer(sockPath) {
  fs.mkdirSync(path.dirname(sockPath), { recursive: true });
  // stale 소켓 파일 제거(이전 호스트가 깔끔히 못 지우고 죽은 경우).
  try {
    fs.unlinkSync(sockPath);
  } catch {
    // 없으면 무시
  }
  const server = net.createServer(handleClient);
  server.on("error", (e) => {
    log(`socket server error: ${e.message}`);
    shutdown(1);
  });
  server.listen(sockPath, () => log(`listening on ${sockPath}`));
  return server;
}

// TCP는 보조 채널(VM 컨테이너 클라용). basePort부터 위로 probe해 빈 포트에 바인드하고 실제 포트를
// resolve로 넘긴다. 바인드 실패해도 Unix 소켓은 살아있어야 하므로 non-fatal(resolve(null)).
function startTcpServer(startPort, resolve) {
  let attempt = 0;
  const tryPort = (port) => {
    const server = net.createServer(handleClient);
    server.once("error", (e) => {
      if (e.code === "EADDRINUSE" && attempt < TCP_PROBE_MAX) {
        attempt += 1;
        tryPort(port + 1);
        return;
      }
      log(`tcp server error (non-fatal): ${e.message}`);
      resolve(null);
    });
    server.listen(port, TCP_BIND, () => {
      log(`tcp listening on ${TCP_BIND}:${port}`);
      tcpServer = server;
      resolve(port);
    });
  };
  tryPort(startPort);
}

// endpoint 파일에 실제 바인드한 소켓/포트를 광고(name 모드 전용). pid는 디버깅·테스트 식별용이다 —
// ⚠️ 클라의 생존판별(process.kill)에 쓰지 말 것: 컨테이너는 host pid를 다른 namespace라 못 봐
//    정상 endpoint를 죽었다 오판한다(그래서 server.js는 stale을 connect 실패 폴백으로만 처리).
// tmp+rename으로 원자적 write — 클라가 부분 기록을 읽는 창을 없앤다.
function writeEndpointFile(file, name, sockPath, tcpPort) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({ name, sock: sockPath, tcpPort, pid: process.pid })
    );
    fs.renameSync(tmp, file);
  } catch (e) {
    log(`endpoint file write failed (non-fatal): ${e.message}`);
  }
}

// 소켓 경로에 살아있는 리스너가 있는지 probe. 붙으면 live(cb(true)), refused/ENOENT면 stale·부재(cb(false)).
function probeLiveSocket(sockPath, cb) {
  const s = net.connect(sockPath);
  let settled = false; // connect/error가 둘 다 오는 경우 cb 이중 호출 방지
  const done = (live) => {
    if (settled) return;
    settled = true;
    try {
      s.destroy();
    } catch {
      // 무시
    }
    cb(live);
  };
  s.once("connect", () => done(true));
  s.once("error", () => done(false));
}

// 확장이 hello로 알린 프로필 이름 기반으로 자기 엔드포인트를 바인드한다.
// 재바인드 금지 — 첫 바인드만 유지(hello의 name이 나중에 바뀌어도 무시). 단순성 우선.
// ⚠️ 같은 slug의 형제 호스트(빈 이름→default 충돌, slug 접힘 충돌)가 이미 살아있는 소켓을 서빙 중이면
// 뺏지 않는다(probe로 확인) — 뺏으면 먼저 뜬 호스트가 unlink된 inode를 쥔 좀비가 된다. stale/부재면 바인드.
function onHello(name) {
  if (bound) return;
  bound = true; // 멱등 + probe 진행 중 중복 hello 차단
  const dir = tabShotDir();
  const sockPath = sockPathFor(dir, name);
  const endpointFile = endpointFileFor(dir, name);
  probeLiveSocket(sockPath, (live) => {
    if (live) {
      // 형제 호스트가 이미 서빙 중. boundSockPath/boundEndpointFile을 세팅하지 않아 shutdown이
      // 형제의 소켓·endpoint 파일을 지우지 않는다.
      log(`profile "${name || "(empty)"}" already served by a live host — idling (no bind)`);
      return;
    }
    boundSockPath = sockPath;
    boundEndpointFile = endpointFile;
    log(`binding endpoint for profile "${name || "(empty)"}"`);
    sockServer = startSocketServer(sockPath);
    startTcpServer(basePortFor(name), (tcpPort) => {
      writeEndpointFile(endpointFile, name, sockPath, tcpPort);
    });
  });
}

// 하위호환/테스트 해치: TAB_SHOT_SOCK가 있으면 hello를 기다리지 않고 startup 즉시 그 정확한 경로에
// 바인드(name 유도 안 함), TCP는 TAB_SHOT_TCP_PORT(기본 17872). endpoint 파일은 안 쓴다.
if (process.env.TAB_SHOT_SOCK) {
  bound = true;
  boundSockPath = process.env.TAB_SHOT_SOCK;
  const tcpPort = Number.parseInt(process.env.TAB_SHOT_TCP_PORT ?? "17872", 10);
  log(`binding fixed endpoint (TAB_SHOT_SOCK) — ${boundSockPath}`);
  sockServer = startSocketServer(boundSockPath);
  // 고정 포트 모드: probe 없이 그 포트 하나만(테스트 계약 유지). 실패는 non-fatal.
  const server = net.createServer(handleClient);
  server.on("error", (e) => log(`tcp server error (non-fatal): ${e.message}`));
  server.listen(tcpPort, TCP_BIND, () =>
    log(`tcp listening on ${TCP_BIND}:${tcpPort}`)
  );
  tcpServer = server;
}

// 호스트는 확장이 살아있는 동안만 존재(stdin이 곧 확장 포트) → 무조건 ping해 SW 유휴 종료를 막는다.
const pinger = setInterval(() => {
  process.stdout.write(encodeFrame({ __tabshot: "ping" }));
}, PING_MS);

// 확장 포트가 닫히면 Chrome이 stdin을 EOF 처리 → 호스트 종료(좀비 방지).
function shutdown(code = 0) {
  clearInterval(pinger);
  relay.detachExtension(); // 종료가 느려도 대기 중 클라 요청을 즉시 실패 회신
  try {
    sockServer?.close();
  } catch {
    // 무시
  }
  try {
    tcpServer?.close();
  } catch {
    // 무시
  }
  try {
    if (boundSockPath) fs.unlinkSync(boundSockPath);
  } catch {
    // 무시
  }
  try {
    if (boundEndpointFile) fs.unlinkSync(boundEndpointFile);
  } catch {
    // 무시
  }
  process.exit(code);
}
process.stdin.on("end", () => shutdown(0));
process.stdin.on("close", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));
