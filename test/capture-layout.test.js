import { test } from "node:test";
import assert from "node:assert/strict";
import { pickCaptureLayout } from "../extension/capture-layout.js";

// 뷰포트 1280x800, 콘텐츠 1280x4000(세로 스크롤), 스크롤 0
const metrics0 = {
  cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 1280, clientHeight: 800 },
  cssContentSize: { width: 1280, height: 4000 },
};

test("viewport mode (region 없음) → 뷰포트 크기 + 스크롤 보존", () => {
  const l = pickCaptureLayout(metrics0, {});
  assert.equal(l.useViewportLayout, true);
  assert.equal(l.width, 1280);
  assert.equal(l.height, 800);
});

test("fullPage → 콘텐츠 전체 크기, viewport 레이아웃 아님", () => {
  const l = pickCaptureLayout(metrics0, { fullPage: true });
  assert.equal(l.useViewportLayout, false);
  assert.equal(l.height, 4000);
});

test("region이 뷰포트 안에 완전 포함(fixed 모달 케이스) → 뷰포트 레이아웃", () => {
  // scrollY=0에서 화면 중앙에 뜬 v-dialog 모달 box
  const l = pickCaptureLayout(metrics0, { region: { x: 340, y: 200, width: 600, height: 400 } });
  assert.equal(l.useViewportLayout, true);
  assert.equal(l.height, 800); // 콘텐츠(4000) 아님 → fixed 제자리 렌더
});

test("region이 below-fold(뷰포트 벗어남) → 콘텐츠 레이아웃(회귀 없음)", () => {
  const l = pickCaptureLayout(metrics0, { region: { x: 0, y: 1500, width: 600, height: 300 } });
  assert.equal(l.useViewportLayout, false);
  assert.equal(l.height, 4000);
});

test("region 하단이 뷰포트 경계 살짝 초과 → 콘텐츠 레이아웃", () => {
  const l = pickCaptureLayout(metrics0, { region: { x: 0, y: 700, width: 100, height: 200 } }); // y+h=900 > 800
  assert.equal(l.useViewportLayout, false);
});

test("스크롤된 상태에서 region이 현재 뷰포트 안 → 뷰포트 레이아웃 + 스크롤 보존", () => {
  const scrolled = {
    cssLayoutViewport: { pageX: 0, pageY: 1000, clientWidth: 1280, clientHeight: 800 },
    cssContentSize: { width: 1280, height: 4000 },
  };
  const l = pickCaptureLayout(scrolled, { region: { x: 100, y: 1100, width: 400, height: 300 } });
  assert.equal(l.useViewportLayout, true);
  assert.equal(l.width, 1280);
  assert.equal(l.height, 800);
  assert.equal(l.scrollY, 1000);
});

test("fullPage=true가 region-in-viewport보다 우선 → 콘텐츠 레이아웃", () => {
  const l = pickCaptureLayout(metrics0, { fullPage: true, region: { x: 0, y: 0, width: 100, height: 100 } });
  assert.equal(l.useViewportLayout, false);
  assert.equal(l.height, 4000);
});

test("경계 1px 여유(EPS)로 정확히 맞닿는 region 포함 판정", () => {
  const l = pickCaptureLayout(metrics0, { region: { x: 0, y: 0, width: 1280, height: 800 } });
  assert.equal(l.useViewportLayout, true);
});
