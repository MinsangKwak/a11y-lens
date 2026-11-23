'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// suggest.ts — **미달 자리에 고칠 색을 제안한다.** 수정 요청서가 "대비 부족" 에서 멈추지 않게 한다.
//
// 외주사가 받는 요청은 "4.5 를 넘겨 주세요" 보다 "#767676 으로 바꿔 주세요" 일 때 한 번에 고쳐진다.
// 다만 제안은 판정이 아니다 — 판정은 AUDIT 이 하고, 여기서는 그 판정을 넘는 가장 가까운 색을 찾는다.
//
// 바탕은 그대로 두고 글자색만 움직인다. 바탕은 브랜드·레이아웃과 얽혀 바꾸기 어렵고,
// 글자색은 한 줄 CSS 로 끝난다. 바탕까지 바꿔야만 넘는 경우는 null 로 돌려 사람이 정하게 한다.
//
// 잴 수 없는 자리(그림·그라데이션 바탕)는 글자색을 제안하지 않는다. 위치마다 바탕 밝기가 달라
// 어떤 색을 골라도 통과를 보장할 수 없다 — 단색 받침을 깔도록 suggestBacking 을 쓴다.
// ─────────────────────────────────────────────────────────────────────────────

/** 제안 한 건. 판정과 같은 열쇠(선택자)는 호출하는 쪽이 붙인다 */
export interface Suggestion {
  /** 보고서·CSS 에 그대로 쓸 #RRGGBB */
  hex: string;
  /** 제안한 색의 명암비. 보여 줄 때 부풀지 않게 소수 둘째 자리에서 내림한다 */
  ratio: number;
  /** 원래 색이 이미 기준을 넘었으면 true — 수정본에 실제 적용된 값을 보여 줄 때 쓴다 */
  unchanged: boolean;
}

type Rgb = [number, number, number];

// AUDIT 이 내보내는 rgb(…) 와 사람이 적는 #RGB · #RRGGBB 를 받는다
const parse = (value: string): Rgb | null => {
  const text = value.trim().toLowerCase();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
  }
  const rgb = text.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (!rgb) return null;
  const channels = [rgb[1], rgb[2], rgb[3]].map(Number);
  return channels.every((c) => c >= 0 && c <= 255) ? (channels as Rgb) : null;
};

// AUDIT 은 페이지 안에서 돌아 이 함수를 가져다 쓸 수 없다(지침 3장). 같은 WCAG 2.1 식을 core 안에 한 번 더 둔다.
// 두 식이 어긋나면 "제안한 색이 다시 미달" 이 나오므로 test/suggest.test.mjs 가 AUDIT 의 실측값과 맞춰 본다
const lum = (rgb: Rgb): number => {
  const c = rgb.map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};

const ratioOf = (a: Rgb, b: Rgb): number => {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const toHex = (rgb: Rgb): string => '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('').toUpperCase();

// 반올림한 값을 보여 주면 4.497 이 4.50 으로 보여 "통과인데 왜 미달이냐" 가 된다. 내려서 보여 준다
const shown = (ratio: number): number => Math.floor(ratio * 100) / 100;

/** 두 색의 명암비. 읽을 수 없는 색이면 null */
export function contrastRatio(fg: string, bg: string): number | null {
  const a = parse(fg);
  const b = parse(bg);
  return a && b ? ratioOf(a, b) : null;
}

/**
 * 바탕을 유지한 채 기준을 넘는 가장 가까운 글자색을 찾는다.
 * 검정 쪽·흰색 쪽으로 한 단계씩 옮겨 처음 넘는 색을 각각 구하고, 원래 색과 더 가까운 쪽을 고른다.
 * 통과 판정은 반올림 전 값으로 한다 — AUDIT 과 같은 잣대다.
 */
export function suggestColor(fg: string, bg: string, required: number): Suggestion | null {
  const ink = parse(fg);
  const back = parse(bg);
  if (!ink || !back) return null;
  const now = ratioOf(ink, back);
  if (now >= required) return { hex: toHex(ink), ratio: shown(now), unchanged: true };

  let best: { rgb: Rgb; ratio: number; distance: number } | null = null;
  for (const end of [0, 255]) {
    for (let step = 1; step <= 255; step++) {
      const rgb = ink.map((c) => Math.round(c + ((end - c) * step) / 255)) as Rgb;
      const ratio = ratioOf(rgb, back);
      if (ratio < required) continue;
      const distance = rgb.reduce((sum, c, i) => sum + (c - ink[i]) ** 2, 0);
      if (!best || distance < best.distance) best = { rgb, ratio, distance };
      break;
    }
  }
  return best ? { hex: toHex(best.rgb), ratio: shown(best.ratio), unchanged: false } : null;
}

/**
 * 그림·그라데이션 위 글자에 깔 단색 받침을 고른다. 글자색은 그대로 두고 검정·흰색 중 대비가 큰 쪽을 낸다.
 * 받침을 깔아도 기준을 못 넘는 글자색(중간 회색 등)이면 null — 글자색부터 바꿔야 한다.
 */
export function suggestBacking(fg: string, required: number): Suggestion | null {
  const ink = parse(fg);
  if (!ink) return null;
  const options = ([[0, 0, 0], [255, 255, 255]] as Rgb[]).map((rgb) => ({ rgb, ratio: ratioOf(ink, rgb) }));
  const pick = options[0].ratio >= options[1].ratio ? options[0] : options[1];
  return pick.ratio >= required ? { hex: toHex(pick.rgb), ratio: shown(pick.ratio), unchanged: false } : null;
}
