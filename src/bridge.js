// MCP 서버 ↔ native-host 사이의 요청/응답 상관(correlation) 코어.
// 소켓 구현(Unix 소켓 adapt 셈)을 주입받아 단위테스트가 실 소켓·Chrome 없이 돌게 한다.

export class Bridge {
  constructor({ timeoutMs = 10000 } = {}) {
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.seq = 0;
    this.pending = new Map(); // id -> {resolve, reject, timer}
  }

  // 확장이 접속하면 호출. 단일 활성 소켓만 유지(마지막 연결 우선) — 확장 인스턴스는 하나라는 전제.
  attach(socket) {
    // 소켓 교체 시 옛 소켓 대상의 pending은 새 소켓이 답할 수 없음 → 즉시 reject해 누수·오상관 방지
    this.#rejectAll(new Error("extension reconnected before reply"));
    this.socket = socket;
    socket.on("message", (raw) => this.#onMessage(raw));
    socket.on("close", () => {
      if (this.socket === socket) {
        this.socket = null;
        // 소켓이 끊기면 그 소켓 대상 pending은 응답이 영영 안 옴(takeover로 끊긴 경우 등) → 10s 타임아웃을
        // 기다리지 말고 즉시 reject.
        this.#rejectAll(new Error("extension disconnected before reply"));
      }
    });
  }

  #rejectAll(err) {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  get connected() {
    return !!this.socket;
  }

  #onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return; // 깨진 프레임은 무시 — 상관 못 하는 응답은 버린다
    }
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    this.pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new Error(msg.error || "extension reported failure"));
  }

  send(cmd, params = {}) {
    if (!this.socket) {
      return Promise.reject(
        new Error("extension not connected — load the tab-shot extension in Chrome")
      );
    }
    const id = ++this.seq;
    const payload = JSON.stringify({ id, cmd, ...params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`extension timeout after ${this.timeoutMs}ms for cmd=${cmd}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      // ws.send는 소켓이 closing/closed면 동기 throw → pending·timer 정리 안 하면 영구 잔류
      try {
        this.socket.send(payload);
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }
}
