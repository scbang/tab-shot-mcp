// 프로필별 엔드포인트 규약(호스트·클라이언트 공유). 프로필마다 확장 SW가 호스트를 각각 spawn하는데,
// 예전엔 전부 단일 소켓을 두고 경쟁해 승자가 arbitrary했다. 이제 각 호스트는 자기 프로필 이름에서
// 유도한 **고유** 엔드포인트(Unix 소켓 + TCP 포트)를 바인드하고, 클라이언트는
// TAB_SHOT_PROFILE로 어느 프로필에 붙을지 고른다 → 여러 프로필이 동시에 서로 다른 클라를 섬긴다.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export function tabShotDir() {
  return process.env.TAB_SHOT_DIR || path.join(os.homedir(), ".tab-shot");
}

// 프로필 이름(이메일 등)을 파일시스템·엔드포인트 키로 안전한 slug으로. 호스트/클라가 반드시 동일 결과.
export function slug(name) {
  const s = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return s || "default";
}

export function sockPathFor(dir, name) {
  return path.join(dir, `host-${slug(name)}.sock`);
}

// 호스트가 실제로 바인드한 소켓/포트를 광고하는 프로필별 파일(프로필당 1개 → 동시쓰기 경쟁 없음).
// 클라이언트는 이 파일을 읽어 실제 포트를 알아낸다(포트를 양쪽에서 재해시하지 않음).
export function endpointFileFor(dir, name) {
  return path.join(dir, `endpoint-${slug(name)}.json`);
}

// 이름에서 결정론적 시작 포트(djb2). 재시작·재부팅을 넘어 프로필→포트가 안정적이라 VM 포트포워딩·
// 방화벽 규칙이 예측 가능하다(포트 0 임의할당이면 매번 바뀜). 충돌 시 호스트가 위로 probe하고 실제
// 포트를 endpoint 파일에 광고하므로 클라는 재해시가 아니라 그 파일을 읽는다.
export function basePortFor(name, base = 17880, range = 500) {
  let h = 5381;
  const s = String(name || "default");
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return base + (h % range);
}

// endpoint 광고 파일을 읽어 {name,sock,tcpPort,pid} 객체로. 없거나 손상이면 null(호출부에서 재시도).
export function readEndpointFile(dir, name) {
  try {
    return JSON.parse(fs.readFileSync(endpointFileFor(dir, name), "utf8"));
  } catch {
    return null;
  }
}

// dir에 endpoint 파일이 정확히 1개일 때 그 내용을 반환(그 외 0개=미기동·2개+=모호는 null).
// 무설정 단일프로필 클라가 "떠 있는 유일한 프로필"에 자동으로 붙기 위함 — 여럿이면 target 지정 강제.
export function soleEndpoint(dir) {
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith("endpoint-") && f.endsWith(".json"));
    if (files.length !== 1) return null;
    return JSON.parse(fs.readFileSync(path.join(dir, files[0]), "utf8"));
  } catch {
    return null;
  }
}
