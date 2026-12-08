'use strict';
import { t } from '../lib/i18n.js';
// 검사 프레임에서 단독으로 실행한다. 기본 미리보기의 조작 영역만 측정한다.
// minimum 은 한 변의 최소 CSS px 이다. 24(WCAG 2.2 AA 2.5.8)가 기본이고, 터치 화면 점검은 44(WCAG 2.5.5)를 넘긴다
export function collectSmallTargets(doc, minimum) {
  const min = minimum === 44 ? 44 : 24;
  const section = { title: min === 44 ? t('44px 보다 작은 터치 대상 후보') : t('작은 조작 대상 후보'), total: 0, items: [] };
  const win = doc.defaultView;
  if (!win || !doc.body) return section;
  const roles = new Set(['button', 'link', 'tab', 'checkbox', 'radio', 'switch', 'option', 'combobox', 'listbox', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'slider', 'spinbutton', 'textbox', 'searchbox', 'treeitem']);
  const interactive = 'a[href], button, input, select, textarea, summary, [role], [onclick], [contenteditable]';
  const ignoreText = 'input, textarea, select, option, output, [contenteditable]:not([contenteditable="false" i]), [role="textbox" i], [role="searchbox" i], [role="combobox" i], [role="spinbutton" i]';
  const trim = (text) => (text || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const safeText = (root) => {
    if (!root || root.closest(ignoreText)) return '';
    if (root.matches('img')) return trim(root.getAttribute('alt'));
    const chunks = [];
    let length = 0;
    const walker = doc.createTreeWalker(root, 5, {
      acceptNode(node) {
        return node.nodeType === 1 && node.matches(ignoreText + ', script, template, style, noscript') ? 2 : 1;
      },
    });
    for (let node = walker.nextNode(); node && length < 100; node = walker.nextNode()) {
      const piece = node.nodeType === 3 ? trim(node.data) : node.localName === 'img' ? trim(node.getAttribute('alt')) : '';
      if (piece) { chunks.push(piece); length += piece.length; }
    }
    return trim(chunks.join(' '));
  };
  const nameOf = (element) => {
    const ids = (element.getAttribute('aria-labelledby') || '').trim().split(/\s+/).slice(0, 40);
    const fromIds = trim(ids.map((id) => safeText(doc.getElementById(id))).join(' '));
    const label = trim(Array.from(element.labels || [], safeText).join(' '));
    return fromIds || trim(element.getAttribute('aria-label')) || label || safeText(element) || trim(element.getAttribute('alt') || element.getAttribute('title')) || t('이름 확인 필요');
  };
  const positions = new WeakMap();
  const selectorOf = (element) => {
    const path = [];
    for (let part = element; part !== doc.body; part = part.parentElement) {
      if (!positions.has(part)) {
        let index = 0;
        for (const sibling of part.parentElement.children) positions.set(sibling, ++index);
      }
      path.unshift(':nth-child(' + positions.get(part) + ')');
    }
    return 'body > ' + path.join(' > ');
  };
  const size = (n) => {
    const rounded = Math.round(n * 1000) / 1000;
    return n < min && rounded === min ? t('{min} 미만', { min }) : String(rounded);
  };
  const measure = (rect) => size(rect.width) + ' × ' + size(rect.height) + ' CSS px';
  const folded = (element) => {
    let details = element.parentElement?.closest('details:not([open])');
    while (details) {
      if (!details.querySelector(':scope > summary')?.contains(element)) return true;
      details = details.parentElement?.closest('details:not([open])');
    }
    return false;
  };
  for (const element of doc.body.querySelectorAll(interactive)) {
    if (element.matches(':disabled, input[type="hidden"]') || element.closest('[inert], [hidden]')) continue;
    if (element.localName === 'summary' && (element.parentElement?.localName !== 'details' || element.parentElement.querySelector(':scope > summary') !== element)) continue;
    const editHost = element.isContentEditable && !element.parentElement?.isContentEditable;
    if (!element.matches('a[href], button, input, select, textarea, summary, [onclick]') && !editHost && !roles.has(element.getAttribute('role')?.trim().split(/\s+/)[0])) continue;
    const style = win.getComputedStyle(element);
    if (style.visibility !== 'visible' || style.pointerEvents === 'none' || folded(element)) continue;
    if (element.checkVisibility && !element.checkVisibility()) continue;
    const rects = Array.from(element.getClientRects()).filter((box) => box.width > 0 && box.height > 0);
    if (!rects.length || rects.some((box) => box.width >= min && box.height >= min)) continue;
    section.total += 1;
    if (section.items.length >= 80) continue;
    const details = [measure(element.getBoundingClientRect())];
    if (rects.length > 1) {
      const largest = rects.reduce((best, current) => current.width * current.height > best.width * best.height ? current : best);
      details.push(t('여러 줄의 전체 경계 · 가장 큰 조각 {0}', { 0: measure(largest) }));
    }
    if (element.labels?.length) details.push(t('연결된 레이블의 조작 영역 확인'));
    details.push(t('주변 간격·문장 속 링크·동등한 조작 수단 등 예외를 직접 확인'));
    section.items.push({ label: nameOf(element), detail: details.join(' · '), selector: selectorOf(element) });
  }
  return section;
}
