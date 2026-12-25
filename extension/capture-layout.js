// 캡쳐 레이아웃 결정(순수 함수) — CDP/chrome.* 의존 없이 단위 테스트 가능하게 분리.
// 콘텐츠 크기 에뮬레이션은 position:fixed 요소를 문서 원점 기준 단일 레이아웃으로 합성하므로,
// viewport에 떠 있던 fixed 모달(Vuetify v-dialog 등)이 page 좌표 clip에서 누락된다.
// region이 현재 뷰포트 안에 완전히 들어오면 뷰포트 크기로 두고 스크롤만 보존 → fixed가 제자리로
// 렌더되고(region 없는 뷰포트 캡쳐와 동일 경로) clip이 sub-area를 정확히 잘라낸다.

// 부동소수 getBoundingClientRect ↔ 정수 레이아웃 메트릭 경계 오차 흡수용 1px 여유.
const EPS = 1;

export function pickCaptureLayout(metrics, { fullPage = false, region = null } = {}) {
  const lv = metrics.cssLayoutViewport;
  const c = metrics.cssContentSize;
  const regionInViewport =
    !fullPage &&
    !!region &&
    region.x >= lv.pageX - EPS &&
    region.y >= lv.pageY - EPS &&
    region.x + region.width <= lv.pageX + lv.clientWidth + EPS &&
    region.y + region.height <= lv.pageY + lv.clientHeight + EPS;
  const useViewportLayout = (!fullPage && !region) || regionInViewport;
  return {
    useViewportLayout,
    width: Math.ceil(useViewportLayout ? lv.clientWidth : c.width),
    height: Math.ceil(useViewportLayout ? lv.clientHeight : c.height),
    scrollX: Math.trunc(lv.pageX),
    scrollY: Math.trunc(lv.pageY),
  };
}
