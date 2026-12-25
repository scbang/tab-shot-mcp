import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8")).version;

test("manifest 와 lock 의 버전이 package.json 과 같다", () => {
  assert.equal(read("extension/manifest.json"), read("package.json"));
  assert.equal(read("mcpb/manifest.json"), read("package.json"));
  assert.equal(read("package-lock.json"), read("package.json"));
});
