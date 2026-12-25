import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import {
  slug,
  sockPathFor,
  endpointFileFor,
  basePortFor,
  readEndpointFile,
  soleEndpoint,
} from "../src/endpoint.js";

// --- slug(name) ---

test("slug: 영숫자 아닌 연속문자를 _ 하나로 접고 소문자화한다", () => {
  assert.equal(slug("dev@example.com"), "dev_example_com");
});

test("slug: 대문자를 소문자화하고 구분자를 _로 접는다", () => {
  assert.equal(slug("A.B@C"), "a_b_c");
});

test("slug: 앞뒤 비영숫자에서 온 _를 제거한다", () => {
  assert.equal(slug("@@dev@@"), "dev");
});

test("slug: 빈 문자열은 default", () => {
  assert.equal(slug(""), "default");
});

test("slug: null은 default", () => {
  assert.equal(slug(null), "default");
});

test("slug: undefined는 default", () => {
  assert.equal(slug(undefined), "default");
});

test("slug: 결정론적 — 같은 입력은 항상 같은 출력", () => {
  const a = slug("dev@example.com");
  const b = slug("dev@example.com");
  assert.equal(a, b);
});

test("slug: 의미가 다른 두 이름은 서로 다른 slug", () => {
  assert.notEqual(slug("dev@example.com"), slug("bot@example.com"));
});

// --- sockPathFor / endpointFileFor ---

test("sockPathFor: dir 아래 경로이고 basename에 slug이 포함된다", () => {
  const dir = "/tmp/somewhere";
  const p = sockPathFor(dir, "dev@example.com");
  assert.equal(path.dirname(p), dir);
  assert.ok(path.basename(p).includes(slug("dev@example.com")));
});

test("endpointFileFor: dir 아래 경로이고 basename에 slug이 포함된다", () => {
  const dir = "/tmp/somewhere";
  const p = endpointFileFor(dir, "dev@example.com");
  assert.equal(path.dirname(p), dir);
  assert.ok(path.basename(p).includes(slug("dev@example.com")));
});

test("sockPathFor: 서로 다른 name은 서로 다른 소켓 경로", () => {
  const dir = "/tmp/somewhere";
  assert.notEqual(
    sockPathFor(dir, "dev@example.com"),
    sockPathFor(dir, "bot@example.com"),
  );
});

test("endpointFileFor: 서로 다른 name은 서로 다른 endpoint 파일 경로", () => {
  const dir = "/tmp/somewhere";
  assert.notEqual(
    endpointFileFor(dir, "dev@example.com"),
    endpointFileFor(dir, "bot@example.com"),
  );
});

// --- basePortFor ---

test("basePortFor: 결정론적 — 같은 name은 항상 같은 포트", () => {
  assert.equal(
    basePortFor("dev@example.com"),
    basePortFor("dev@example.com"),
  );
});

test("basePortFor: 기본 범위 [17880, 18380) 안에 든다", () => {
  const p = basePortFor("dev@example.com");
  assert.ok(p >= 17880 && p < 17880 + 500, `포트 ${p}가 기본 범위 밖`);
});

test("basePortFor: 사용자 지정 base/range 범위를 지킨다", () => {
  const base = 30000;
  const range = 10;
  const p = basePortFor("dev@example.com", base, range);
  assert.ok(p >= base && p < base + range, `포트 ${p}가 지정 범위 밖`);
});

// --- readEndpointFile(dir, name) ---
// 임시 dir에 endpointFileFor 경로로 파일을 직접 만들어 검증(구현 블라인드 — 관측 계약만).

function mkTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tabshot-epfile-"));
}

test("readEndpointFile: 그 name의 endpoint 파일을 읽어 파싱한 객체를 반환한다", () => {
  const dir = mkTmpDir();
  try {
    const name = "dev@example.com";
    const payload = { name, sock: "/x/y.sock", tcpPort: 17999, pid: 4242 };
    fs.writeFileSync(endpointFileFor(dir, name), JSON.stringify(payload));
    assert.deepEqual(readEndpointFile(dir, name), payload);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readEndpointFile: 파일이 없으면 null", () => {
  const dir = mkTmpDir();
  try {
    assert.equal(readEndpointFile(dir, "dev@example.com"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readEndpointFile: 손상된 JSON이면 예외 없이 null", () => {
  const dir = mkTmpDir();
  try {
    const name = "dev@example.com";
    fs.writeFileSync(endpointFileFor(dir, name), "{ not json ");
    assert.equal(readEndpointFile(dir, name), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- soleEndpoint(dir) ---

test("soleEndpoint: endpoint 파일이 정확히 1개면 그 내용을 파싱해 반환한다", () => {
  const dir = mkTmpDir();
  try {
    const name = "dev@example.com";
    const payload = { name, sock: "/a/b.sock", tcpPort: 18001, pid: 7 };
    fs.writeFileSync(endpointFileFor(dir, name), JSON.stringify(payload));
    assert.deepEqual(soleEndpoint(dir), payload);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("soleEndpoint: endpoint 파일이 0개면 null(미기동)", () => {
  const dir = mkTmpDir();
  try {
    assert.equal(soleEndpoint(dir), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("soleEndpoint: endpoint 파일이 2개 이상이면 null(모호)", () => {
  const dir = mkTmpDir();
  try {
    fs.writeFileSync(
      endpointFileFor(dir, "dev@example.com"),
      JSON.stringify({ name: "dev@example.com", tcpPort: 1 }),
    );
    fs.writeFileSync(
      endpointFileFor(dir, "bot@example.com"),
      JSON.stringify({ name: "bot@example.com", tcpPort: 2 }),
    );
    assert.equal(soleEndpoint(dir), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
