'use strict';
// 명암비 계산 화면의 입력 다루기. 명암비·추천색 계산은 core 가 하고, 여기서는 사람이 적은 색을 읽기만 한다

// #RGB · #RRGGBB · 샵 없는 값 · rgb(…) 를 #RRGGBB 로 맞춘다. 읽을 수 없으면 null
export const normalizeColor = (value) => {
  const text = String(value ?? '').trim().toLowerCase();
  const hex = text.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1];
    return '#' + h.toUpperCase();
  }
  const rgb = text.match(/^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)$/);
  if (!rgb) return null;
  const channels = [rgb[1], rgb[2], rgb[3]].map(Number);
  if (channels.some((c) => c > 255)) return null;
  return '#' + channels.map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
};

// 주소 뒤에 색을 실어 같은 계산을 다른 사람에게 보낸다. 서버를 거치지 않는 공유다
export const toHash = (fg, bg) => `#fg=${fg.slice(1)}&bg=${bg.slice(1)}`;

export const fromHash = (hash) => {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const fg = normalizeColor(params.get('fg'));
  const bg = normalizeColor(params.get('bg'));
  return fg && bg ? { fg, bg } : null;
};

// 검사 보고서와 같게 소수 둘째 자리로 반올림해 보여 준다. 다만 반올림한 값이 기준에 닿는데 실제로는 미달이면 내린다
// 4.497 이 4.50 으로 보이면 "통과인데 왜 미달이냐" 가 된다
export const shownRatio = (ratio, thresholds = []) => {
  const rounded = Math.round(ratio * 100) / 100;
  const misleading = thresholds.some((t) => ratio < t && rounded >= t);
  return (misleading ? Math.floor(ratio * 100) / 100 : rounded).toFixed(2);
};
