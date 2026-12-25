import { test } from "node:test";
import assert from "node:assert/strict";
import { Bridge } from "../src/bridge.js";

class FakeSocket {
  constructor() {
    this.sent = [];
    this.handlers = {};
  }
  on(ev, cb) {
    this.handlers[ev] = cb;
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  emit(ev, arg) {
    this.handlers[ev]?.(arg);
  }
  // 서버가 보낸 마지막 요청 id로 응답을 흘려보냄
  reply(body) {
    const last = this.sent[this.sent.length - 1];
    this.emit("message", Buffer.from(JSON.stringify({ id: last.id, ...body })));
  }
}

test("send rejects when no extension connected", async () => {
  const b = new Bridge();
  await assert.rejects(b.send("list_tabs"), /not connected/);
});

test("send resolves with result on matching ok reply", async () => {
  const b = new Bridge();
  const s = new FakeSocket();
  b.attach(s);
  const p = b.send("capture", { selector: "x" });
  assert.equal(s.sent[0].cmd, "capture");
  assert.equal(s.sent[0].selector, "x");
  assert.ok(s.sent[0].id > 0);
  s.reply({ ok: true, result: { dataUrl: "d", url: "u" } });
  assert.deepEqual(await p, { dataUrl: "d", url: "u" });
});

test("send rejects on ok:false reply with error", async () => {
  const b = new Bridge();
  const s = new FakeSocket();
  b.attach(s);
  const p = b.send("capture");
  s.reply({ ok: false, error: "no tab matches: zzz" });
  await assert.rejects(p, /no tab matches: zzz/);
});

test("mismatched id is ignored (no resolve/reject)", async () => {
  const b = new Bridge({ timeoutMs: 40 });
  const s = new FakeSocket();
  b.attach(s);
  const p = b.send("list_tabs");
  s.emit("message", Buffer.from(JSON.stringify({ id: 999, ok: true, result: [] })));
  await assert.rejects(p, /timeout/); // 원 요청은 매칭 안 돼 타임아웃
});

test("timeout rejects and clears pending", async () => {
  const b = new Bridge({ timeoutMs: 30 });
  const s = new FakeSocket();
  b.attach(s);
  await assert.rejects(b.send("list_tabs"), /timeout after 30ms/);
  assert.equal(b.pending.size, 0);
});

test("close clears active socket so next send rejects", async () => {
  const b = new Bridge();
  const s = new FakeSocket();
  b.attach(s);
  s.emit("close");
  assert.equal(b.connected, false);
  await assert.rejects(b.send("list_tabs"), /not connected/);
});

test("socket close rejects in-flight pending immediately (no 10s hang)", async () => {
  const b = new Bridge({ timeoutMs: 10000 });
  const s = new FakeSocket();
  b.attach(s);
  const p = b.send("capture");
  s.emit("close");
  await assert.rejects(p, /disconnected before reply/);
  assert.equal(b.pending.size, 0);
});

test("send clears pending and rejects when socket.send throws", async () => {
  const b = new Bridge();
  const s = new FakeSocket();
  s.send = () => { throw new Error("WebSocket is not open"); };
  s.on = (ev, cb) => { s.handlers[ev] = cb; };
  b.attach(s);
  await assert.rejects(b.send("list_tabs"), /WebSocket is not open/);
  assert.equal(b.pending.size, 0);
});

test("attach rejects stale pending from a replaced socket", async () => {
  const b = new Bridge();
  const s1 = new FakeSocket();
  b.attach(s1);
  const stale = b.send("list_tabs");
  const rej = assert.rejects(stale, /reconnected before reply/);
  b.attach(new FakeSocket()); // 재연결 → 옛 pending 정리돼야 함
  await rej;
  assert.equal(b.pending.size, 0);
});

test("concurrent requests correlate by id independently", async () => {
  const b = new Bridge();
  const s = new FakeSocket();
  b.attach(s);
  const p1 = b.send("list_tabs");
  const p2 = b.send("capture");
  const [r1, r2] = [s.sent[0].id, s.sent[1].id];
  // 두 번째를 먼저 응답해도 올바른 프라미스로 라우팅돼야 함
  s.emit("message", Buffer.from(JSON.stringify({ id: r2, ok: true, result: "B" })));
  s.emit("message", Buffer.from(JSON.stringify({ id: r1, ok: true, result: "A" })));
  assert.equal(await p1, "A");
  assert.equal(await p2, "B");
});
