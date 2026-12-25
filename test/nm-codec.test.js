import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFrame, FrameDecoder } from "../src/nm-codec.js";

test("encode→decode round-trips an object", () => {
  const d = new FrameDecoder();
  const out = d.push(encodeFrame({ id: 7, cmd: "capture" }));
  assert.deepEqual(out, [{ id: 7, cmd: "capture" }]);
});

test("decoder reassembles a frame split across chunks", () => {
  const frame = encodeFrame({ hello: "월드" });
  const d = new FrameDecoder();
  assert.deepEqual(d.push(frame.subarray(0, 3)), []); // 길이 프리픽스 일부만
  assert.deepEqual(d.push(frame.subarray(3)), [{ hello: "월드" }]);
});

test("decoder yields multiple frames from one chunk", () => {
  const d = new FrameDecoder();
  const buf = Buffer.concat([encodeFrame({ a: 1 }), encodeFrame({ b: 2 })]);
  assert.deepEqual(d.push(buf), [{ a: 1 }, { b: 2 }]);
});

test("decoder holds a partial trailing frame until completed", () => {
  const d = new FrameDecoder();
  const f1 = encodeFrame({ a: 1 });
  const f2 = encodeFrame({ b: 2 });
  const combined = Buffer.concat([f1, f2]);
  const firstPart = combined.subarray(0, f1.length + 2);
  assert.deepEqual(d.push(firstPart), [{ a: 1 }]);
  assert.deepEqual(d.push(combined.subarray(f1.length + 2)), [{ b: 2 }]);
});

test("large payload (멀티 KB) survives framing", () => {
  const big = { data: "x".repeat(200000) };
  const d = new FrameDecoder();
  assert.deepEqual(d.push(encodeFrame(big)), [big]);
});
