// Chrome 네이티브 메시징 프레이밍: 4바이트 길이 프리픽스(네이티브 바이트오더) + UTF-8 JSON.
// 확장↔native-host 사이 stdio에서 쓴다. host→ext 단일 메시지는 1MB 한도(작은 명령·ping뿐이라 무방),
// ext→host는 64MiB까지(스샷 base64가 이 방향으로 흐름).

import os from "node:os";

const LE = os.endianness() === "LE";

export function encodeFrame(obj) {
  const json = Buffer.from(JSON.stringify(obj), "utf8");
  const len = Buffer.allocUnsafe(4);
  if (LE) len.writeUInt32LE(json.length, 0);
  else len.writeUInt32BE(json.length, 0);
  return Buffer.concat([len, json]);
}

// 스트림 청크 경계에 무관하게 완성된 프레임만 떼어낸다(부분 프레임은 버퍼에 남겨 다음 push에서 완성).
export class FrameDecoder {
  constructor() {
    this.buf = Buffer.alloc(0);
  }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    while (this.buf.length >= 4) {
      const len = LE ? this.buf.readUInt32LE(0) : this.buf.readUInt32BE(0);
      if (this.buf.length < 4 + len) break;
      const json = this.buf.subarray(4, 4 + len).toString("utf8");
      this.buf = this.buf.subarray(4 + len);
      try {
        out.push(JSON.parse(json));
      } catch {
        // 깨진 프레임은 버린다 — 길이 프리픽스로 이미 경계는 맞춰 다음 프레임은 정상 파싱
      }
    }
    return out;
  }
}
