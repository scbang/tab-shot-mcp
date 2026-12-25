#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Bridge } from "./bridge.js";
import { resolveOutPath, writeImage } from "./imagefile.js";
import { tabShotDir, readEndpointFile, soleEndpoint } from "./endpoint.js";

// native-host가 여는 소켓/TCP에 클라이언트로 붙는다. 호스트는 Chrome이 확장 connectNative로 spawn/kill
// → 이 MCP 서버는 세션과 함께 떴다 진다(얇은 클라).
// colima/lima VM 컨테이너에선 macOS가 바인드한 Unix 소켓에 connect 불가(virtiofs 너머 EOPNOTSUPP).
// 그때만 게이트웨이(192.168.5.2 = VM→host loopback)의 TCP로 폴백.
const TCP_HOST = process.env.TAB_SHOT_TCP_HOST || "192.168.5.2";
const TCP_PORT = Number.parseInt(process.env.TAB_SHOT_TCP_PORT ?? "17872", 10);

// target 프로필: TAB_SHOT_PROFILE(env) > <tabShotDir>/target-profile(file) > null(레거시).
function readTarget() {
  const env = (process.env.TAB_SHOT_PROFILE || "").trim();
  if (env) return env;
  try {
    return fs.readFileSync(path.join(tabShotDir(), "target-profile"), "utf8").trim() || null;
  } catch {
    return null;
  }
}
const TARGET = readTarget();

// ep 객체 → connect 시도 목록(unix sock 우선, 그다음 VM 컨테이너용 TCP).
// stale endpoint(죽은 호스트가 남긴 파일)는 sock ECONNREFUSED로 자연히 넘어가고 TCP도 대개
// ECONNREFUSED다 → 별도 pid 생존체크는 두지 않는다(컨테이너는 host pid를 다른 namespace라 못 봐
// 정상 endpoint를 죽었다 오판하기 때문). 드문 잔여 위험: 죽은 호스트의 stale
// tcpPort가 그 사이 다른 프로필 호스트에 재점유되면 오접속(단일사용자·재시작 시 self-heal이라 수용).
function targetsForEndpoint(ep) {
  if (!ep) return [];
  const list = [];
  if (ep.sock) list.push(() => net.connect(ep.sock));
  if (ep.tcpPort) list.push(() => net.connect({ host: TCP_HOST, port: ep.tcpPort }));
  return list;
}

// connect 시도 순서를 만든다. target 있으면 그 프로필 endpoint 파일을 매번 다시 읽어 최신 sock/port
// 반영(미기동이면 빈 목록 → 조용히 not-connected, 다음 호출에서 재시도).
// target 없으면: 레거시 고정 sock → endpoint 파일이 **정확히 1개**면 그 유일 프로필(무설정 단일프로필
// 자동, name-모드 호스트는 host.sock을 안 만들기 때문) → 레거시 고정 TCP 순. 고정 TCP(192.168.5.2)는
// 라우트 없는 호스트에서 SYN이 hang할 수 있어 **맨 뒤**에 둔다(로컬은 그 전에 붙고, connect 타임아웃도 있음).
function buildTargets() {
  if (TARGET) return targetsForEndpoint(readEndpointFile(tabShotDir(), TARGET));
  const sockPath =
    process.env.TAB_SHOT_SOCK || path.join(os.homedir(), ".tab-shot", "host.sock");
  return [
    () => net.connect(sockPath),
    ...targetsForEndpoint(soleEndpoint(tabShotDir())),
    () => net.connect({ host: TCP_HOST, port: TCP_PORT }),
  ];
}

const { version: VERSION } = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
);
const bridge = new Bridge();
let socket = null;
let connecting = false;

// net.Socket을 Bridge가 기대하는 인터페이스(send/on('message'|'close'))로 감싼다. 개행 JSON 프레이밍.
function adapt(sock) {
  let buf = "";
  return {
    send: (payload) => sock.write(payload.endsWith("\n") ? payload : payload + "\n"),
    on: (ev, cb) => {
      if (ev === "message") {
        sock.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            if (line.trim()) cb(line); // Bridge.#onMessage가 JSON.parse(raw.toString())
          }
        });
      } else {
        sock.on(ev, cb);
      }
    },
  };
}

function connect() {
  if (connecting || (socket && !socket.destroyed)) return;
  connecting = true;
  // 매 connect 시도마다 endpoint 파일을 다시 읽어 최신 sock/port 반영(프로필 미기동이면 빈 목록).
  const targets = buildTargets();
  // targets를 순서대로 시도. 각 시도가 connect 전에 error나면(ENOENT/ECONNREFUSED/EOPNOTSUPP) 다음으로.
  const tryAt = (i) => {
    if (i >= targets.length) {
      connecting = false; // 전부 실패 — 조용히 not-connected 유지(다음 호출에서 재시도)
      return;
    }
    const s = targets[i]();
    let settled = false; // connect/error/timeout 중 하나만 다음으로 진행(이중 advance 방지)
    const advance = () => {
      if (settled) return;
      settled = true;
      try {
        s.destroy();
      } catch {
        // 무시
      }
      tryAt(i + 1);
    };
    // 라우트 없는 사설 IP(192.168.5.2) 등에서 SYN이 무한 hang하면 connecting=true가 재시도를 막는다
    // → 짧은 타임아웃으로 다음 타깃(또는 not-connected)으로 넘긴다.
    s.setTimeout(1500, advance);
    s.once("connect", () => {
      if (settled) return;
      settled = true;
      s.setTimeout(0); // 연결됐으니 타임아웃 해제
      connecting = false;
      socket = s;
      bridge.attach(adapt(s));
    });
    s.on("close", () => {
      if (socket === s) socket = null;
    });
    s.once("error", advance);
  };
  tryAt(0);
}

async function waitForConnection(timeoutMs) {
  const start = Date.now();
  while (!bridge.connected) {
    if (Date.now() - start > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
}

// tool 실행 전 호스트 소켓 연결 보장. 이미 붙어 있으면 즉시 통과.
async function withBridge(fn) {
  if (!bridge.connected) connect();
  await waitForConnection(2000);
  return fn();
}

const server = new McpServer({ name: "tab-shot-mcp", version: VERSION });

server.registerTool(
  "list_tabs",
  {
    description:
      "List open Chrome tabs via the tab-shot extension. Returns id/title/url/active/windowId. Requires the tab-shot extension loaded and connected.",
    inputSchema: {},
  },
  async () =>
    withBridge(async () => {
      const tabs = await bridge.send("list_tabs");
      return { content: [{ type: "text", text: JSON.stringify(tabs, null, 2) }] };
    })
);

server.registerTool(
  "capture_tab",
  {
    description:
      "Capture a Chrome tab to a local PNG file and return the absolute path. `selector` matches a tab by id, url substring, or title substring (default: the active tab). `out_path` may be a file (.png) or a directory (auto-names). Rides the real logged-in Chrome session via the extension and captures via chrome.debugger/CDP; a background tab is activated briefly and the previous focus is restored. `full_page: true` captures the whole scrollable page. `region` ({x,y,width,height} in CSS page pixels) captures just that rectangle (overrides full_page). Default (neither) = current viewport at its scroll position. `scale` is the pixel density (default 2 for retina sharpness; use 1 for smaller files on non-HiDPI).",
    inputSchema: {
      out_path: z.string(),
      selector: z.string().optional(),
      full_page: z.boolean().optional(),
      scale: z.number().positive().optional(),
      region: z
        .object({
          x: z.number(),
          y: z.number(),
          width: z.number().positive(),
          height: z.number().positive(),
        })
        .optional(),
    },
  },
  async ({ out_path, selector, full_page, scale, region }) =>
    withBridge(async () => {
      const { dataUrl, url } = await bridge.send("capture", {
        selector,
        fullPage: full_page ?? false,
        scale,
        region,
      });
      const finalPath = await writeImage(dataUrl, resolveOutPath(out_path));
      return {
        content: [{ type: "text", text: `saved: ${finalPath}\ntab: ${url}` }],
      };
    })
);

connect();
await server.connect(new StdioServerTransport());

// MCP 클라이언트(부모)가 죽어 stdin EOF면 좀비로 남지 않게 종료.
const shutdown = () => process.exit(0);
process.stdin.on("close", shutdown);
process.stdin.on("end", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
