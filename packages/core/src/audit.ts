'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// audit.ts — **안 보이는 글자를 재는 자.** 브라우저 안에서 도는 자족적 함수 한 개.
//
// 왜 함수 하나로 묶여 있나 — 이 함수는 소스로 직렬화되어 남의 페이지 안에서 돈다.
// Playwright 는 page.evaluate(AUDIT, opts), Electron 은
// executeJavaScriptInIsolatedWorld(`(${AUDIT})(...)`) 로 같은 몸을 넘긴다.
// 그래서 **바깥 스코프의 값을 참조할 수 없다** — import 한 상수도, 모듈 안의 헬퍼도 못 쓴다.
// 타입은 빌드에서 사라지므로 마음껏 쓴다. 값만 안 된다.
//
// 기준은 호출하는 쪽이 넣는다. 자체 회귀 검사(3.0, "아예 안 보임")와
// 외주 검수(4.5, WCAG AA)가 같은 엔진을 쓰면서 잣대만 다를 수 있어야 한다.
// ─────────────────────────────────────────────────────────────────────────────

import type { AuditOptions, AuditResult, Finding, Verdict } from './types.js';

type Color = { rgb: number[]; a: number };

/** 페이지 안에서 돌 함수. 바깥 스코프의 값을 쓰지 않는다 */
export const AUDIT = (o: AuditOptions): AuditResult => {
  // 상대 휘도 — WCAG 2.1 정의 그대로
  const lum = (rgb: number[]): number => {
    const c = rgb.map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };

  const clear: Color = { rgb: [0, 0, 0], a: 0 };
  const canvas: Color = { rgb: [255, 255, 255], a: 1 };
  const parse = (value: string): Color | null => {
    if (value === 'transparent') return clear;
    const srgb = value.startsWith('color(srgb ');
    if (!srgb && !/^rgba?\(/.test(value)) return null;
    const components = value.slice(value.indexOf(srgb ? ' ' : '(') + 1, -1).trim().split(/[\s,/]+/).map(Number);
    if (components.length < 3 || components.length > 4 || !components.every(Number.isFinite)) return null;
    const rgb = components.slice(0, 3).map((channel) => channel * (srgb ? 255 : 1));
    if (rgb.some((channel) => channel < 0 || channel > 255)) return null;
    return { rgb, a: components[3] ?? 1 };
  };

  // 부모의 opacity는 자식의 글자와 배경을 먼저 합성한 묶음 전체에 적용된다.
  const over = (top: Color, bottom: Color): Color => {
    if (top.a === 1 || bottom.a === 0) return top;
    if (top.a === 0) return bottom;
    const below = bottom.a * (1 - top.a);
    const a = top.a + below;
    return { rgb: top.rgb.map((v, i) => (v * top.a + bottom.rgb[i] * below) / a), a };
  };

  const ids = new Set<string>();
  const repeated = new Set<string>();
  for (const node of document.querySelectorAll('[id]')) {
    if (ids.has(node.id)) repeated.add(node.id);
    ids.add(node.id);
  }

  // 다시 찾을 수 있는 경로를 만든다. 클래스 나열만으론 그 요소를 특정할 수 없어
  // 외주사에 "어디요?" 를 되묻게 된다 — nth-of-type 으로 유일성을 준다
  const pathOf = (el: Element): string => {
    const parts: string[] = [];
    let rooted = false;
    for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
      if (n.id && !repeated.has(n.id)) { parts.unshift('#' + CSS.escape(n.id)); rooted = true; break; }
      const tag = n.tagName.toLowerCase();
      const kin = n.parentElement ? [...n.parentElement.children].filter((s) => s.tagName === n.tagName) : [n];
      parts.unshift(kin.length > 1 ? tag + ':nth-of-type(' + (kin.indexOf(n) + 1) + ')' : tag);
    }
    if (!rooted) parts.unshift('body');
    return parts.join(' > ');
  };

  const painted = (el: Element, ink: Color) => {
    let text = ink;
    let background = clear;
    for (let n: Element | null = el; n; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (Number(style.opacity) === 0) return 'hidden';
      if (style.filter !== 'none' || style.mixBlendMode !== 'normal') return null;
      if (background.a < 1) {
        const layer = parse(style.backgroundColor);
        if (!layer || style.backgroundImage !== 'none') return null;
        text = over(text, layer);
        background = over(background, layer);
      }
      const opacity = Number(style.opacity);
      if (opacity < 1) {
        text = { rgb: text.rgb, a: text.a * opacity };
        background = { rgb: background.rgb, a: background.a * opacity };
      }
    }
    return { fg: over(text, canvas).rgb, bg: over(background, canvas).rgb };
  };

  // WCAG 의 큰 글씨 — 18pt(24px), 굵으면 14pt(18.66px).
  // 이 분기가 없으면 정당하게 통과한 제목을 전부 위반으로 잡아 보고서 신뢰를 잃는다
  const isLarge = (px: number, weight: number): boolean => px >= 24 || (weight >= 700 && px >= 18.66);

  const show = (c: number[]): string => 'rgb(' + c.map((x) => Math.round(x)).join(', ') + ')';

  // 합의된 예외 색을 화면에 그려진 표기로 바꿔 둔다 — 브라우저에게 변환을 시킨다
  const probe = document.createElement('span');
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const allowed = new Set<string>();
  for (const raw of o.allowedColors || []) {
    probe.style.color = '';
    probe.style.color = raw;
    if (!probe.style.color) continue;
    const color = parse(getComputedStyle(probe).color);
    if (color?.a === 1) allowed.add(show(color.rgb));
  }
  probe.remove();

  const findings: Finding[] = [];
  let scanned = 0;

  for (const el of document.querySelectorAll('body, body *')) {
    // 자기 자식 텍스트만 본다 — 조상까지 세면 같은 글귀를 깊이만큼 되짚는다
    const text = [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => (n.textContent ?? '').trim())
      .join(' ')
      .trim();
    if (!text) continue;

    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const box = el.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) continue;

    const fg = parse(cs.color);
    const colors = fg ? painted(el, fg) : null;
    if (colors === 'hidden' || (fg?.a === 0 && colors)) continue;
    scanned += 1;

    const px = parseFloat(cs.fontSize) || 16;
    const weight = parseInt(cs.fontWeight, 10) || 400;
    const large = isLarge(px, weight);
    const required = large ? o.minLarge : o.minNormal;
    const rect = { x: box.x, y: box.y, w: box.width, h: box.height };
    const font = { px, weight };
    const base = { required, large, selector: pathOf(el), text: text.slice(0, 60), rect, font };

    if (!colors) {
      findings.push({ ...base, verdict: 'undeterminable', ratio: null, fg: cs.color, bg: null });
      continue;
    }

    const [a, b] = [lum(colors.fg), lum(colors.bg)];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio >= required) continue;

    const verdict: Verdict = allowed.has(show(colors.fg)) || allowed.has(show(colors.bg)) ? 'allowed' : 'fail';
    findings.push({ ...base, verdict, ratio: +ratio.toFixed(2), fg: show(colors.fg), bg: show(colors.bg) });
  }

  return { findings, scanned };
};
