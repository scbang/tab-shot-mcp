// native-host의 멀티플렉서. 여러 MCP 클라이언트가 각자 id로 명령을 보내는데(두 클라가 동시에 id=1을
// 쓸 수 있음) 단일 확장으로 합쳐 보내고 응답을 원래 클라로 되돌려야 한다. 글로벌 id를 새로 부여해
// (글로벌id → {클라, 원래id}) 매핑하고, 확장 응답에서 글로벌id를 원래id로 복원해 해당 클라에만 보낸다.
//
// 전송은 콜백 주입(attachExtension/addClient)이라 stdio·소켓 없이 단위테스트 가능.

export class Relay {
  constructor() {
    this.seq = 0;
    this.inflight = new Map(); // gid -> { clientKey, origId }
    this.extSend = null;
    this.clients = new Map(); // clientKey -> sendFn
  }

  attachExtension(sendFn) {
    this.extSend = sendFn;
  }

  // 확장이 끊기면 대기 중인 모든 요청을 실패로 회신(영구 대기 방지) 후 매핑 초기화.
  detachExtension() {
    this.extSend = null;
    for (const [gid, { clientKey, origId }] of this.inflight) {
      const send = this.clients.get(clientKey);
      if (send) send({ id: origId, ok: false, error: "extension not connected" });
      this.inflight.delete(gid);
    }
  }

  addClient(clientKey, sendFn) {
    this.clients.set(clientKey, sendFn);
  }

  removeClient(clientKey) {
    this.clients.delete(clientKey);
    // 떠난 클라 대상 inflight는 응답해도 받을 곳이 없으므로 제거(메모리 누수 방지).
    for (const [gid, entry] of this.inflight) {
      if (entry.clientKey === clientKey) this.inflight.delete(gid);
    }
  }

  // 클라이언트 명령 → 확장. 확장이 없으면 즉시 실패 회신.
  fromClient(clientKey, msg) {
    const reply = this.clients.get(clientKey);
    if (!this.extSend) {
      if (reply) reply({ id: msg.id, ok: false, error: "extension not connected" });
      return;
    }
    const gid = ++this.seq;
    this.inflight.set(gid, { clientKey, origId: msg.id });
    this.extSend({ ...msg, id: gid });
  }

  // 확장 응답 → 원래 클라이언트. 매칭 없으면(이미 떠난 클라 등) 버린다.
  fromExtension(msg) {
    const entry = this.inflight.get(msg.id);
    if (!entry) return;
    this.inflight.delete(msg.id);
    const send = this.clients.get(entry.clientKey);
    if (send) send({ ...msg, id: entry.origId });
  }
}
