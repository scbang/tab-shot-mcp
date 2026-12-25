// 개행 구분 JSON 프레이밍: native-host ↔ MCP 서버 사이 Unix 도메인 소켓에서 쓴다.
// JSON.stringify는 raw LF를 안 내보내므로(제어문자 이스케이프) 개행이 안전한 구분자.
// 이 소켓은 우리 것이라 메시지 크기 한도 없음(스샷 응답 base64가 여기로 흐름).

export function encodeLine(obj) {
  return JSON.stringify(obj) + "\n";
}

// 청크를 모아 완성된 줄만 파싱해 내보낸다. 부분 줄은 다음 push까지 버퍼에 남긴다.
export class LineDecoder {
  constructor() {
    this.buf = "";
  }
  push(chunk) {
    this.buf += chunk.toString("utf8");
    const out = [];
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        // 깨진 줄 무시
      }
    }
    return out;
  }
}
