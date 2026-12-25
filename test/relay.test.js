import { test } from "node:test";
import assert from "node:assert/strict";
import { Relay } from "../src/relay.js";

// 확장/클라 전송을 배열에 기록하는 테스트 하니스
function harness() {
  const ext = [];
  const r = new Relay();
  r.attachExtension((m) => ext.push(m));
  const mkClient = (key) => {
    const sent = [];
    r.addClient(key, (m) => sent.push(m));
    return sent;
  };
  return { r, ext, mkClient };
}

test("클라 명령은 글로벌 id로 리매핑돼 확장으로, 응답은 원래 id로 클라에 복원", () => {
  const { r, ext, mkClient } = harness();
  const c = mkClient("c1");
  // origId=100 → 첫 글로벌 id는 1이라 리맵이 결정론적으로 관찰됨(우연한 일치 회피)
  r.fromClient("c1", { id: 100, cmd: "list_tabs" });
  assert.equal(ext.length, 1);
  assert.equal(ext[0].id, 1, "글로벌 id(1)로 리맵");
  r.fromExtension({ id: 1, ok: true, result: ["tab"] });
  assert.deepEqual(c, [{ id: 100, ok: true, result: ["tab"] }]);
});

test("두 클라가 같은 id를 써도 응답이 올바른 클라로 라우팅된다", () => {
  const { r, ext, mkClient } = harness();
  const a = mkClient("a");
  const b = mkClient("b");
  r.fromClient("a", { id: 1, cmd: "capture" });
  r.fromClient("b", { id: 1, cmd: "list_tabs" });
  const [gA, gB] = [ext[0].id, ext[1].id];
  assert.notEqual(gA, gB);
  // 순서 뒤바꿔 응답해도 각자에게
  r.fromExtension({ id: gB, ok: true, result: "B" });
  r.fromExtension({ id: gA, ok: true, result: "A" });
  assert.deepEqual(a, [{ id: 1, ok: true, result: "A" }]);
  assert.deepEqual(b, [{ id: 1, ok: true, result: "B" }]);
});

test("확장 미연결이면 클라에 즉시 실패 회신", () => {
  const r = new Relay();
  const sent = [];
  r.addClient("c1", (m) => sent.push(m));
  r.fromClient("c1", { id: 5, cmd: "capture" });
  assert.deepEqual(sent, [{ id: 5, ok: false, error: "extension not connected" }]);
});

test("확장 끊기면 inflight 전부 실패 회신", () => {
  const { r, ext, mkClient } = harness();
  const c = mkClient("c1");
  r.fromClient("c1", { id: 9, cmd: "capture" });
  assert.equal(ext.length, 1);
  r.detachExtension();
  assert.deepEqual(c, [{ id: 9, ok: false, error: "extension not connected" }]);
});

test("떠난 클라 대상 응답은 버려진다(에러 없음)", () => {
  const { r, ext, mkClient } = harness();
  mkClient("c1");
  r.fromClient("c1", { id: 1, cmd: "capture" });
  const gid = ext[0].id;
  r.removeClient("c1");
  // 응답이 늦게 와도 라우팅 대상 없음 → no-op
  assert.doesNotThrow(() => r.fromExtension({ id: gid, ok: true, result: "x" }));
});

test("매칭 없는 확장 응답은 무시", () => {
  const { r } = harness();
  assert.doesNotThrow(() => r.fromExtension({ id: 999, ok: true }));
});
