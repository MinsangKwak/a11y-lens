'use strict';
import { t } from './i18n.js';
// 시안과 구현 화면의 픽셀 대조. 캔버스와 떼어 RGBA 배열만 받아 node 테스트로 경계를 확인한다

export { IMAGE_LIMITS } from './limits.js';

// RGB 각 채널 차이가 모두 이 값 이하면 같은 픽셀로 본다. 내보내기·압축이 만드는 미세한 차이를 흡수한다
export const TOLERANCE = 16;
// 긴 변을 이 크기로 줄여 대조한다. 큰 캡처를 그대로 비교하면 브라우저가 멈춘다
const MAX_SIDE = 800;
// 내보내기 반올림으로 1px 어긋나는 정도는 같은 비율로 본다
const ASPECT_SLACK = 0.005;

export const sameAspect = (w1, h1, w2, h2) => {
  const a = w1 * h2;
  const b = w2 * h1;
  return Math.abs(a - b) <= Math.max(a, b) * ASPECT_SLACK;
};

export const fitSize = (w, h) => {
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
};

// 같은 크기의 RGBA 두 장을 대조한다. 다른 픽셀은 진하게, 같은 픽셀은 원래 밝기를 옅게 남긴 지도를 함께 낸다
export const comparePixels = (a, b, tolerance = TOLERANCE) => {
  if (a.length !== b.length || a.length % 4) throw new Error(t('두 이미지의 픽셀 수가 다릅니다.'));
  const total = a.length / 4;
  const mask = new Uint8ClampedArray(a.length);
  let matches = 0;
  for (let i = 0; i < a.length; i += 4) {
    const same = Math.abs(a[i] - b[i]) <= tolerance && Math.abs(a[i + 1] - b[i + 1]) <= tolerance && Math.abs(a[i + 2] - b[i + 2]) <= tolerance;
    if (same) matches++;
    const level = Math.round(222 + (0.1 * (a[i] + a[i + 1] + a[i + 2])) / 3);
    mask[i] = same ? level : 214;
    mask[i + 1] = same ? level : 51;
    mask[i + 2] = same ? level : 108;
    mask[i + 3] = 255;
  }
  return { total, matches, changed: total - matches, mask };
};

// 99.95% 이상이어도 다른 픽셀이 있으면 100% 로 보이지 않게 한다 — 버튼 하나가 다른데 "완전 일치" 로 읽히면 안 된다
export const percentText = ({ total, matches, changed }) => {
  const p = (100 * matches) / total;
  return changed > 0 && p >= 99.95 ? t('99.9% 이상(일부 다름)') : `${p.toFixed(1)}%`;
};

// 수동 점검표의 일치율. 사람이 판정한 항목만 분모로 삼는다 — 미확인을 넣으면 확인하지 않은 것이 불일치로 섞인다
export const checklistRate = (entries) => {
  const judged = entries.filter((e) => e !== '미확인');
  return judged.length ? Math.round((100 * judged.filter((e) => e === '일치').length) / judged.length) : null;
};
