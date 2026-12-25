import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeLine, LineDecoder } from "../src/line-codec.js";

test("encode appends newline; decode parses it back", () => {
  const line = encodeLine({ id: 1, ok: true });
  assert.ok(line.endsWith("\n"));
  assert.deepEqual(new LineDecoder().push(line), [{ id: 1, ok: true }]);
});

test("decoder splits multiple newline-delimited objects", () => {
  const d = new LineDecoder();
  const buf = encodeLine({ a: 1 }) + encodeLine({ b: 2 });
  assert.deepEqual(d.push(Buffer.from(buf)), [{ a: 1 }, { b: 2 }]);
});

test("decoder holds partial line until newline arrives", () => {
  const d = new LineDecoder();
  assert.deepEqual(d.push('{"a":'), []);
  assert.deepEqual(d.push('1}\n'), [{ a: 1 }]);
});

test("embedded newline in string value does not break framing", () => {
  // JSON.stringify는 raw LF를 \\n으로 이스케이프 → 구분자와 충돌 안 함
  const obj = { text: "line1\nline2" };
  const d = new LineDecoder();
  assert.deepEqual(d.push(encodeLine(obj)), [obj]);
});

test("blank lines are skipped", () => {
  const d = new LineDecoder();
  assert.deepEqual(d.push("\n\n" + encodeLine({ a: 1 })), [{ a: 1 }]);
});
