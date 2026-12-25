// 네이티브 메시징 호스트(io.github.scbang.tab_shot)에 connectNative로 붙어 캡쳐 명령을 받는다.
// 호스트는 Chrome이 spawn/kill — self-hosted WS 포트가 없어 세션 간 경쟁·좀비가 없다.
// 연결된 native port는 SW를 살리고(Chrome 105+), 호스트의 주기 ping이 유휴 타이머를 리셋한다.
// MV3 SW가 유휴 종료되면 port가 끊기므로 alarm으로 재연결한다.

import { pickCaptureLayout } from "./capture-layout.js";

const HOST_NAME = "io.github.scbang.tab_shot";
const RECONNECT_MS = 3000;

// claude-in-chrome이 페이지에 주입하는 에이전트 인디케이터 오버레이(코랄 글로우 보더·팬텀 커서·정지 버튼).
// 캡쳐에 찍히지 않게 숨겼다(__tsHidden에 보관) 복원한다. id prefix로 매칭 — 버전업에 비교적 견고.
const AGENT_OVERLAY_SELECTOR =
  '[id^="claude-agent-"],[id^="claude-phantom-"],[id^="claude-static-indicator"]';
// [element, 원래 인라인 display] 쌍을 보관 → 복원 시 인라인값을 잃지 않음(''로 덮으면 display:flex 등이 날아감)
const HIDE_AGENT_OVERLAYS = `window.__tsHidden=[];document.querySelectorAll('${AGENT_OVERLAY_SELECTOR}').forEach(e=>{if(e.style.display!=='none'){window.__tsHidden.push([e,e.style.display]);e.style.display='none';}});`;
const SHOW_AGENT_OVERLAYS = `(window.__tsHidden||[]).forEach(([e,d])=>{e.style.display=d;});window.__tsHidden=[];`;

let port = null;
let myProfile = ""; // 이 프로필의 resolved 이름(override 또는 프로필 이메일). hello로 보고 + list_tabs 태깅

// 프로필 이름 결정: options에서 설정한 값(chrome.storage.local, 프로필마다 분리)이 있으면 그걸 쓰고,
// 비어 있으면 이 프로필의 로그인 이메일(chrome.identity)로 자동 적용한다. 멀티프로필에서 프로필마다
// SW가 호스트를 각각 spawn하는데, 각 호스트는 이 이름에서 유도한 **고유** 엔드포인트를 바인드하고
// (경쟁 없음) MCP 클라가 TAB_SHOT_PROFILE로 붙을 프로필을 고른다. 대개는 비워두면 이메일로 자동
// 구분되고, 이메일과 다른 값으로 지정(override)하고 싶을 때만 options에 입력한다.
function getStored() {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get("profile", (o) => {
        void chrome.runtime.lastError;
        resolve((o && o.profile && o.profile.trim()) || "");
      });
    } catch {
      resolve("");
    }
  });
}
function getProfileEmail() {
  return new Promise((resolve) => {
    try {
      chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, (info) => {
        void chrome.runtime.lastError;
        resolve((info && info.email) || "");
      });
    } catch {
      resolve("");
    }
  });
}
async function getProfileName() {
  return (await getStored()) || (await getProfileEmail());
}

async function connect() {
  if (port) return; // 이미 연결/연결중이면 재진입 금지(alarm·재연결 동시 호출 대비)
  myProfile = await getProfileName();
  if (port) return; // await 사이 재진입 방지
  port = chrome.runtime.connectNative(HOST_NAME);
  port.onMessage.addListener(onMessage);
  port.onDisconnect.addListener(() => {
    // 호스트 미설치/Chrome 종료 등 → lastError 동기 참조해 unchecked 경고 방지 후 재연결 예약
    void chrome.runtime.lastError;
    port = null;
    setTimeout(connect, RECONNECT_MS);
  });
  // 호스트가 소켓 바인드 여부를 결정할 수 있게 프로필 이름을 가장 먼저 보고(hello).
  send({ __tabshot: "hello", profile: myProfile });
}

// options에서 이름을 바꾸면 즉시 재연결해 호스트가 새 이름으로 엔드포인트를 다시 열게 한다(확장 reload 불필요).
// ⚠️ 자기가 부른 port.disconnect()는 Chrome에서 자기 port의 onDisconnect를 발화시키지 않는다(상대 끊김 전용)
//    → port=null로 직접 리셋하고 재연결을 예약해야 새 이름으로 hello가 나간다.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.profile) {
    // port가 없을 수도(연결 진행 중 등) — 무조건 리셋+재연결 예약. connect()의 이중 가드가 중복을 막는다.
    try { port?.disconnect(); } catch { /* 무시 */ }
    port = null;
    setTimeout(connect, RECONNECT_MS);
  }
});

// 연결된 port가 SW를 살리지만 일부 버전은 5~6분 후 종료 → alarm으로 깨워 끊긴 port를 재연결.
chrome.alarms.create("keepalive", { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "keepalive" && !port) connect();
});
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);

function reply(id, promise) {
  promise
    .then((result) => send({ id, ok: true, result }))
    .catch((e) => send({ id, ok: false, error: String(e?.message || e) }));
}

function send(obj) {
  if (port) {
    try {
      port.postMessage(obj);
    } catch {
      // port가 끊기는 중이면 무시 — onDisconnect가 재연결 처리
    }
  }
}

// connectNative onMessage는 파싱된 객체를 준다(WS의 raw 문자열과 다름).
function onMessage(msg) {
  if (!msg) return;
  if (msg.__tabshot === "ping") {
    send({ __tabshot: "pong" }); // 유휴 타이머 리셋용 keepalive 응답
    return;
  }
  if (msg.cmd === "list_tabs") reply(msg.id, listTabs());
  else if (msg.cmd === "capture") reply(msg.id, capture(msg.selector, msg.fullPage, msg.scale, msg.region));
  else send({ id: msg.id, ok: false, error: `unknown cmd: ${msg.cmd}` });
}

async function listTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.map((t) => ({
    id: t.id,
    title: t.title,
    url: t.url,
    active: t.active,
    windowId: t.windowId,
    profile: myProfile, // 어느 프로필의 탭인지(멀티프로필 게이팅 검증·식별용)
  }));
}

async function resolveTab(selector) {
  if (!selector) {
    const [active] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    if (!active) throw new Error("no active tab");
    return active;
  }
  const tabs = await chrome.tabs.query({});
  const hit =
    tabs.find((t) => String(t.id) === selector) ||
    tabs.find((t) => (t.url || "").includes(selector)) ||
    tabs.find((t) => (t.title || "").includes(selector));
  if (!hit) throw new Error(`no tab matches: ${selector}`);
  return hit;
}

// lastError는 콜백 내부에서 동기 참조해야 unchecked 경고가 안 나므로 콜백 첫 줄에서 캡처.
// 시그니처마다 callback 위치가 달라 가변인자 통합은 무음 실패 위험 → API별 고정 래퍼로 분리.
function attachTab(target) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach(target, "1.3", () => {
      const e = chrome.runtime.lastError;
      e ? reject(new Error(e.message)) : resolve();
    });
  });
}
function sendCdp(target, method, params) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand(target, method, params, (res) => {
      const e = chrome.runtime.lastError;
      e ? reject(new Error(e.message)) : resolve(res);
    });
  });
}
function detachTab(target) {
  return new Promise((resolve, reject) => {
    chrome.debugger.detach(target, () => {
      const e = chrome.runtime.lastError;
      e ? reject(new Error(e.message)) : resolve();
    });
  });
}

// region: {x,y,width,height} CSS 페이지 좌표. 주면 그 사각형만 캡쳐(fullPage 무시).
async function capture(selector, fullPage = false, scale = 2, region = null) {
  const tab = await resolveTab(selector);
  const target = { tabId: tab.id };
  // attach는 try 밖 — 실패 시 finally가 안 돌아 붙지도 않은 탭에 detach를 쏘지 않음
  // (tabId만 맞으면 남의 DevTools 세션도 끊기는 API라 잘못된 detach는 위험)
  await attachTab(target);
  let metricsSet = false;
  let restore = null;
  try {
    // claude-in-chrome 등 다른 확장이 페이지에 주입한 에이전트 인디케이터(코랄 글로우 보더·팬텀 커서·
    // 정지 버튼)는 실제 DOM이라 캡쳐에 찍힌다 → 캡쳐 직전 숨기고 finally에서 복원.
    await sendCdp(target, "Runtime.evaluate", { expression: HIDE_AGENT_OVERLAYS }).catch(() => {});

    // 배경(hidden) 탭은 동적 마운트된 position:fixed 모달을 합성하지 않거나 repaint가 늦어 캡쳐에서
    // 누락/백지가 된다. 에뮬레이션 트릭(콘텐츠 크기=fixed 변위, 뷰포트 크기=스크롤 리셋+백지)은 모두
    // 엣지케이스가 있어, 캡쳐 순간만 탭을 진짜 visible로(윈도우 focus + 탭 active) 만들어 실제 렌더를
    // 얻고 finally에서 원래 포커스/탭을 복원한다(짧은 flicker).
    const winBefore = await chrome.windows.getLastFocused().catch(() => null);
    const [origActive] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    const needActivate = !tab.active || !(winBefore && winBefore.id === tab.windowId);
    if (needActivate) {
      restore = {
        windowId: winBefore && winBefore.focused ? winBefore.id : null,
        tabId: origActive && origActive.id !== tab.id ? origActive.id : null,
      };
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      // visibilityState=visible 전이 + 모달 합성까지 대기(visible 후엔 rAF 발화).
      await sendCdp(target, "Runtime.evaluate", {
        expression:
          "new Promise(r=>{const t=setTimeout(r,1000);(function w(){document.visibilityState==='visible'?requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(t);r(1);})):setTimeout(w,30);})();})",
        awaitPromise: true,
      }).catch(() => {});
    }

    const m = await sendCdp(target, "Page.getLayoutMetrics");
    // deviceScaleFactor=scale로 배율 고정(실제 retina dpr 무시 → 이중적용 없음). 모든 모드 동일 기준.
    // 크기/스크롤 결정은 pickCaptureLayout: viewport·region-in-viewport는 뷰포트 크기+스크롤 보존
    // (fixed 모달 제자리), fullPage·뷰포트 벗어난 region만 콘텐츠 전체(단일 레이아웃).
    const layout = pickCaptureLayout(m, { fullPage, region });
    await sendCdp(target, "Emulation.setDeviceMetricsOverride", {
      width: layout.width,
      height: layout.height,
      deviceScaleFactor: scale,
      mobile: false,
    });
    metricsSet = true;
    if (layout.useViewportLayout) {
      // setDeviceMetricsOverride가 스크롤을 0으로 리셋 → 원래 스크롤 위치 복원(visible 탭이라 repaint됨).
      await sendCdp(target, "Runtime.evaluate", {
        expression: `new Promise(r=>{window.scrollTo(${layout.scrollX},${layout.scrollY});requestAnimationFrame(()=>requestAnimationFrame(()=>r(1)));})`,
        awaitPromise: true,
      }).catch(() => {});
    }
    // dsf가 배율 담당 → clip.scale=1(주면 scale² 이중적용). region만 sub-area clip, 나머지는 전체.
    const opts = region
      ? { format: "png", clip: { x: region.x, y: region.y, width: region.width, height: region.height, scale: 1 } }
      : { format: "png" };
    const { data } = await sendCdp(target, "Page.captureScreenshot", opts);
    // chrome:// 등 캡쳐 불가 대상은 data가 비어 깨진 파일이 저장될 수 있으므로 방어
    if (!data) throw new Error("captureScreenshot returned no data (restricted page?)");
    // CDP는 prefix 없는 raw base64 → 서버의 dataURL 디코더에 맞춰 prefix 부착
    return { dataUrl: `data:image/png;base64,${data}`, url: tab.url };
  } finally {
    await sendCdp(target, "Runtime.evaluate", { expression: SHOW_AGENT_OVERLAYS }).catch(() => {});
    // 에뮬레이션 안 풀면 탭이 강제 크기로 고정됨 → detach가 override를 자동 해제하지만(세션 종속),
    // 보강으로 명시 해제. 실패는 detach가 받쳐주므로 throw 대신 로그(캡쳐 성공을 에러로 덮지 않음).
    if (metricsSet)
      await sendCdp(target, "Emulation.clearDeviceMetricsOverride").catch((e) =>
        console.error("[tab-shot] clearDeviceMetricsOverride failed:", e?.message || e)
      );
    // 캡쳐 위해 뺏은 포커스 복원 — 원래 활성 탭, 그 다음 원래 포커스 윈도우.
    if (restore?.tabId != null)
      await chrome.tabs.update(restore.tabId, { active: true }).catch(() => {});
    if (restore?.windowId != null)
      await chrome.windows.update(restore.windowId, { focused: true }).catch(() => {});
    // 탭 닫힘 등으로 이미 해제됐으면 detach가 에러를 내므로 swallow — 원래 에러가 있으면 그쪽이 reject
    await detachTab(target).catch(() => {});
  }
}

connect();
