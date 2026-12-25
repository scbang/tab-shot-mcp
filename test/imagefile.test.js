import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, rm, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeDataUrl, writeImage, resolveOutPath } from "../src/imagefile.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const DATA_URL = `data:image/png;base64,${PNG.toString("base64")}`;

test("decodeDataUrl extracts mime and bytes", () => {
  const { mime, buffer } = decodeDataUrl(DATA_URL);
  assert.equal(mime, "image/png");
  assert.ok(Buffer.compare(buffer, PNG) === 0);
});

test("decodeDataUrl throws on non-data-url", () => {
  assert.throws(() => decodeDataUrl("https://x/y.png"), /base64 image data URL/);
  assert.throws(() => decodeDataUrl(undefined), /base64 image data URL/);
});

test("resolveOutPath: file path kept, dir gets timestamped name", () => {
  const now = new Date("2026-06-16T10:25:10Z");
  assert.equal(resolveOutPath("/tmp/x.png", now), "/tmp/x.png");
  assert.equal(resolveOutPath("/tmp/shots", now), "/tmp/shots/tab-20260616-102510.png");
});

test("writeImage writes decoded bytes and creates parent dir", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tabshot-img-"));
  const out = join(dir, "nested", "shot.png");
  const res = await writeImage(DATA_URL, out);
  assert.equal(res, out);
  assert.ok(Buffer.compare(await readFile(out), PNG) === 0);
  await rm(dir, { recursive: true, force: true });
});
