'use strict';
// audit.ts — 안 보이는 글자를 재는 자. 브라우저 안에서 도는 자족적 함수 한 개.
//
// 왜 함수 하나로 묶여 있나 — 이 함수는 소스로 직렬화되어 남의 페이지 안에서 돈다.
// CLI는 Playwright의 page.evaluate로, 웹은 격리된 iframe에서 같은 함수를 실행한다.
// 그래서 바깥 스코프의 값을 참조할 수 없다 — import 한 상수도, 모듈 안의 헬퍼도 못 쓴다.
// 타입은 빌드에서 사라지므로 마음껏 쓴다. 값만 안 된다.
//
// 기준은 호출하는 쪽이 넣는다. 자체 회귀 검사(3.0, "아예 안 보임")와
// 외주 검수(4.5, WCAG AA)가 같은 엔진을 쓰면서 잣대만 다를 수 있어야 한다.

import type { AuditOptions, AuditResult, Finding, Verdict } from './types.js';

type Color = { rgb: number[]; a: number };

// 페이지 안에서 돌 함수. 바깥 스코프의 값을 쓰지 않는다
export const AUDIT = (criteria: AuditOptions): AuditResult => {
  // 상대 휘도 — WCAG 2.1 정의 그대로
  const linear = (channel: number): number => {
    const x = channel / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const lum = (rgb: number[]): number => 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);

  // 색 표기를 sRGB 로 바꿔 줄 탐침. 합의된 예외 색도 같은 탐침으로 화면 표기로 바꾼다
  // body 밖에 둔다. body 안에 두면 검사 대상의 형제 순번(nth-of-type)이 달라진다
  const probe = document.createElement('span');
  probe.style.display = 'none';
  document.documentElement.appendChild(probe);

  // 부호와 지수 표기까지 읽는다. 숫자만 긁으면 -0.02 가 0.02 로, 1e-7 이 1 과 7 로 읽힌다
  const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
  const UNREADABLE = 'unreadable' as const;
  const parsed = new Map<string, Color | null | typeof UNREADABLE>();

  // null 은 색이 없다는 뜻이고 UNREADABLE 은 읽지 못했다는 뜻이다. 읽지 못한 색은 추측하지 않고 사람에게 넘긴다.
  // rgb() 는 0~255, color(srgb …) 는 0~1 이다. oklch() · lab() · color(display-p3 …) 같은 표기는
  // 브라우저에게 sRGB 로 바꾸게 한다. 숫자만 읽으면 밝은 oklch 글자가 어두운 색으로 읽혀 미달이 통과로 나온다
  const parse = (value: string | null): Color | null | typeof UNREADABLE => {
    if (!value || value === 'transparent' || value === 'none') return null;
    const known = parsed.get(value);
    if (known !== undefined) return known;
    let text = value;
    if (!/^rgba?\(/.test(text) && !text.startsWith('color(srgb ')) {
      probe.style.color = '';
      probe.style.color = 'color-mix(in srgb, ' + value + ' 100%, transparent)';
      text = probe.style.color ? getComputedStyle(probe).color : '';
    }
    let color: Color | typeof UNREADABLE = UNREADABLE;
    const unit = text.startsWith('color(srgb ') ? 255 : /^rgba?\(/.test(text) ? 1 : 0;
    const m = unit ? text.slice(text.indexOf(unit === 255 ? ' ' : '(') + 1).match(NUM) : null;
    if (m && m.length >= 3) {
      const channel = (x: string) => Math.max(0, Math.min(255, +x * unit));
      color = { rgb: [channel(m[0]), channel(m[1]), channel(m[2])], a: m[3] === undefined ? 1 : Math.max(0, Math.min(1, +m[3])) };
    }
    parsed.set(value, color);
    return color;
  };

  // 반투명 색을 아래 색 위에 올린다
  const over = (top: Color, base: number[]): number[] => top.rgb.map((x, i) => x * top.a + base[i] * (1 - top.a));

  // 같은 부모 아래에서 같은 태그끼리의 순번과 개수. 부모마다 한 번만 센다 —
  // 자리마다 형제를 다시 훑으면 긴 목록에서 요소 수의 제곱만큼 걸린다
  const kin = new Map<Element, { nth: Map<Element, number>; total: Map<string, number> }>();
  const kinOf = (parent: Element) => {
    let k = kin.get(parent);
    if (!k) {
      k = { nth: new Map(), total: new Map() };
      for (const child of parent.children) {
        const n = (k.total.get(child.tagName) ?? 0) + 1;
        k.total.set(child.tagName, n);
        k.nth.set(child, n);
      }
      kin.set(parent, k);
    }
    return k;
  };

  // 다시 찾을 수 있는 경로를 만든다. 클래스 나열만으론 그 요소를 특정할 수 없어
  // 외주사에 "어디요?" 를 되묻게 된다 — nth-of-type 으로 유일성을 준다.
  // id 는 문서에 하나뿐일 때만 뿌리로 삼는다. 겹친 id 를 믿으면 두 자리가 같은 경로가 되어 대조에서 하나가 사라진다
  let ids: Map<string, number> | null = null;
  const idCount = (): Map<string, number> => {
    if (!ids) {
      ids = new Map();
      for (const n of document.querySelectorAll('[id]')) ids.set(n.id, (ids.get(n.id) ?? 0) + 1);
    }
    return ids;
  };
  const pathOf = (el: Element): string => {
    const parts: string[] = [];
    let rooted = false;
    for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
      if (n.id && idCount().get(n.id) === 1) { parts.unshift('#' + CSS.escape(n.id)); rooted = true; break; }
      const tag = CSS.escape(n.tagName.toLowerCase());
      const k = n.parentElement ? kinOf(n.parentElement) : null;
      parts.unshift(k && (k.total.get(n.tagName) ?? 0) > 1 ? tag + ':nth-of-type(' + k.nth.get(n) + ')' : tag);
    }
    if (!rooted) parts.unshift('body');
    return parts.join(' > ');
  };

  // 뒤에 깔린 바탕을 조상까지 거슬러 합성한다.
  // 함께 돌려주는 fade 는 글자에만 걸릴 누적 투명도다 — 바탕을 준 조상의 opacity 는
  // 글자와 바탕을 함께 흐리므로 명암비를 바꾸지 않아 제외한다.
  // 요소의 바탕은 자기 색을 부모의 바탕 위에 올린 것이므로 요소마다 한 번만 계산해 둔다
  type Backdrop = { rgb: number[] | null; fade: number };
  const backdrops = new Map<Element, Backdrop>();
  const backdrop = (el: Element, own?: CSSStyleDeclaration): Backdrop => {
    const known = backdrops.get(el);
    if (known) return known;
    const cs = own ?? getComputedStyle(el);
    let result: Backdrop;
    const c = cs.backgroundImage !== 'none' ? UNREADABLE : parse(cs.backgroundColor);
    // 그림 · 그라데이션이 깔리거나 색을 읽지 못하면 단일 색으로 환산할 수 없다 — 추측하지 않고 사람에게 넘긴다
    if (c === UNREADABLE) result = { rgb: null, fade: 1 };
    else if (c && c.a >= 0.999) result = { rgb: over(c, [255, 255, 255]), fade: 1 };
    else {
      // 끝까지 불투명한 바탕이 없으면 캔버스(흰색) 위에 올린다
      const below: Backdrop = el.parentElement ? backdrop(el.parentElement) : { rgb: [255, 255, 255], fade: 1 };
      result = { rgb: below.rgb && c && c.a > 0 ? over(c, below.rgb) : below.rgb, fade: (Number(cs.opacity) || 0) * below.fade };
    }
    backdrops.set(el, result);
    return result;
  };

  // WCAG 의 큰 글씨 — 18pt(24px), 굵으면 14pt(18.66px).
  // 이 분기가 없으면 정당하게 통과한 제목을 전부 위반으로 잡아 보고서 신뢰를 잃는다
  const isLarge = (px: number, weight: number): boolean => px >= 24 || (weight >= 700 && px >= 18.66);

  const show = (c: number[]): string => 'rgb(' + c.map((x) => Math.round(x)).join(', ') + ')';

  // 합의된 예외 색을 화면에 그려진 표기로 바꿔 둔다 — 브라우저에게 변환을 시킨다
  const allowed = new Set<string>();
  for (const raw of criteria.allowedColors || []) {
    probe.style.color = '';
    probe.style.color = raw;
    const got = getComputedStyle(probe).color;
    if (got) allowed.add(got);
  }

  const findings: Finding[] = [];
  let scanned = 0;

  for (const el of document.querySelectorAll('body *')) {
    // 자기 자식 텍스트만 본다 — 조상까지 세면 같은 글귀를 깊이만큼 되짚는다.
    // 글자를 가진 요소는 일부라 배열을 만들지 않고 자식을 한 번만 훑는다
    let text = '';
    let joined = false;
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType !== 3) continue;
      text += (joined ? ' ' : '') + (n.textContent ?? '').trim();
      joined = true;
    }
    text = text.trim();
    if (!text) continue;

    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const box = el.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) continue;

    const fg = parse(cs.color);
    if (!fg) continue;
    scanned += 1;

    const px = parseFloat(cs.fontSize) || 16;
    const weight = parseInt(cs.fontWeight, 10) || 400;
    const large = isLarge(px, weight);
    const required = large ? criteria.minLarge : criteria.minNormal;
    // 경로는 목록에 실을 자리에서만 만든다. 통과한 글자까지 만들면 큰 문서에서 시간의 대부분을 여기서 쓴다
    const base = () => ({
      required, large, selector: pathOf(el), text: text.slice(0, 60),
      rect: { x: box.x, y: box.y, w: box.width, h: box.height }, font: { px, weight },
    });

    const back = backdrop(el, cs);
    if (fg === UNREADABLE || !back.rgb) {
      // 잴 수 없다. 버리지 않고 "사람이 볼 자리" 로 넘긴다 — 히어로 · 배너가 여기 걸린다
      findings.push({ ...base(), verdict: 'undeterminable', ratio: null, fg: fg === UNREADABLE ? cs.color : show(fg.rgb), bg: null });
      continue;
    }

    // 글자의 알파와 누적 투명도를 바탕 위에 합성해야 실제로 보이는 색이 나온다
    const alpha = fg.a * back.fade;
    if (alpha <= 0.02) continue;
    const seen = over({ rgb: fg.rgb, a: alpha }, back.rgb);

    const [a, b] = [lum(seen), lum(back.rgb)];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio >= required) continue;

    const verdict: Verdict = allowed.has(show(seen)) || allowed.has(show(back.rgb)) ? 'allowed' : 'fail';
    // 반올림한 값이 기준에 닿으면 "4.5 인데 미달" 로 보인다. 그때만 내려서 적는다
    const rounded = +ratio.toFixed(2);
    const shown = rounded >= required ? Math.floor(ratio * 100) / 100 : rounded;
    findings.push({ ...base(), verdict, ratio: shown, fg: show(seen), bg: show(back.rgb) });
  }

  probe.remove();
  return { findings, scanned };
};
