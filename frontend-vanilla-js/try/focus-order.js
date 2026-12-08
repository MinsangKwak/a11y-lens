'use strict';
import { t } from '../lib/i18n.js';
// 검사 문서에 초점을 보내지 않고 현재 DOM에서 순방향 Tab 이동 후보를 읽는다.
export function collectFocusOrder(doc) {
  const title = t('예상 Tab 순서');
  const win = doc.defaultView;
  if (!win || !doc.body) return { title, total: 0, items: [] };

  const summaryOf = (details) => details.querySelector(':scope > summary');
  const modal = doc.activeElement?.closest('dialog:modal') || [...doc.querySelectorAll('dialog:modal')].at(-1);
  const root = modal || doc.body;
  const candidates = root.querySelectorAll('a[href], area[href], button, input, select, textarea, summary, iframe, audio[controls], video[controls], [tabindex], [contenteditable]');
  const groups = new Map();
  const ranked = (entry) => entry.tab || Number.MAX_SAFE_INTEGER;
  const targets = [];
  const inClosedDetails = (element) => {
    let details = element.parentElement?.closest('details:not([open])');
    while (details) {
      if (!summaryOf(details)?.contains(element)) return true;
      details = details.parentElement?.closest('details:not([open])');
    }
    return false;
  };

  const isVisible = (element) => {
    if (element.closest('[inert], [hidden]') || inClosedDetails(element)) return false;
    if (win.getComputedStyle(element).visibility !== 'visible') return false;
    if (element.localName === 'area') {
      const map = element.closest('map[name]');
      return Boolean(map && [...doc.querySelectorAll('img[usemap]')].some((img) => img.getAttribute('usemap') === '#' + map.name && isVisible(img)));
    }
    return element.getClientRects().length !== 0;
  };
  for (const element of candidates) {
    const tab = element.tabIndex;
    const editable = element.isContentEditable && !element.parentElement?.isContentEditable;
    const firstSummary = element.localName === 'summary' && element.parentElement?.localName === 'details' && summaryOf(element.parentElement) === element;
    const frame = element.localName === 'iframe';
    const media = element.matches('audio[controls], video[controls]');
    const explicit = element.hasAttribute('tabindex');
    if (element.matches('input[type="hidden"], :disabled')) continue;
    if (tab < 0 && (explicit || !(editable || firstSummary || frame || media))) continue;
    if (!explicit && element.localName === 'summary' && !firstSummary) continue;
    if (!isVisible(element)) continue;
    const entry = { element, tab: Math.max(0, tab) };
    if (element.matches('input[type="radio"]') && element.name) {
      const owner = element.form || doc;
      if (!groups.has(owner)) groups.set(owner, new Map());
      const group = groups.get(owner);
      const previous = group.get(element.name);
      if (!previous || element.checked || (!previous.element.checked && ranked(entry) < ranked(previous))) group.set(element.name, entry);
    }
    targets.push(entry);
  }
  const stops = targets.filter(({ element }) => {
    if (!element.matches('input[type="radio"]') || !element.name) return true;
    return groups.get(element.form || doc).get(element.name).element === element;
  });
  // 양수 tabindex가 먼저 오며 같은 값과 기본 순서는 문서 순서를 유지한다.
  stops.sort((a, b) => ranked(a) - ranked(b));

  const clean = (value) => (value || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const ignoreText = 'input, textarea, select, option, output, [contenteditable]:not([contenteditable="false" i]), [role="textbox" i], [role="searchbox" i], [role="combobox" i], [role="spinbutton" i]';
  const nodeText = (node) => {
    const named = clean(node.getAttribute('aria-label') || node.getAttribute('alt'));
    if (named || node.closest(ignoreText)) return named;
    const chunks = [];
    let length = 0;
    const walker = doc.createTreeWalker(node, 5, {
      acceptNode(part) {
        return part.nodeType === 1 && part.matches(ignoreText + ', script, style, template, noscript') ? 2 : 1;
      },
    });
    for (let part = walker.nextNode(); part && length < 100; part = walker.nextNode()) {
      const text = part.nodeType === 3 ? clean(part.data) : part.localName === 'img' ? clean(part.getAttribute('alt')) : '';
      if (text) { chunks.push(text); length += text.length; }
    }
    return clean(chunks.join(' '));
  };
  const nameOf = (element) => {
    const refs = (element.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
    const referenced = clean(refs.map((id) => doc.getElementById(id)).filter(Boolean).map(nodeText).join(' '));
    if (referenced) return referenced;
    const aria = clean(element.getAttribute('aria-label'));
    if (aria) return aria;
    const label = clean(Array.from(element.labels || [], nodeText).join(' '));
    if (label) return label;
    if (element.matches('input[type="image"]') && element.alt) return clean(element.alt);
    if (element.matches('input[type="button"], input[type="submit"], input[type="reset"]')) {
      const text = clean(element.getAttribute('value'));
      if (text) return text;
      if (element.type === 'submit') return t('제출');
      if (element.type === 'reset') return t('초기화');
    }
    if (element.matches('button, a, area, summary, [role="button"], [role="link"], [role="tab"]')) {
      const text = nodeText(element);
      if (text) return text;
    }
    return clean(element.getAttribute('title')) || t('이름 확인 필요');
  };
  const descriptor = (element) => {
    const roles = { a: t('링크'), area: t('링크'), button: t('버튼'), textarea: t('여러 줄 입력'), select: t('선택 목록'), summary: t('펼침 항목'), iframe: t('프레임'), audio: t('오디오'), video: t('동영상') };
    const types = { radio: t('라디오 버튼'), checkbox: t('체크박스'), button: t('버튼'), image: t('이미지 버튼'), submit: t('제출 버튼'), reset: t('초기화 버튼') };
    if (element.getAttribute('role')) return t('역할 {0}', { 0: element.getAttribute('role').slice(0, 40) });
    if (element.localName === 'input') return types[element.type] || t('입력란');
    return roles[element.localName] || (element.isContentEditable ? t('편집 영역') : t('초점 대상'));
  };
  const selectorOf = (element) => {
    const path = [];
    let part = element;
    while (part && part !== doc.documentElement) {
      if (part.id && doc.getElementById(part.id) === part) {
        const id = '#' + win.CSS.escape(part.id);
        if (doc.querySelectorAll(id).length === 1) { path.unshift(id); break; }
      }
      if (part === doc.body) { path.unshift('body'); break; }
      let index = 1;
      for (let prev = part.previousElementSibling; prev; prev = prev.previousElementSibling) index++;
      path.unshift(':nth-child(' + index + ')');
      part = part.parentElement;
    }
    return path.join(' > ');
  };
  const items = stops.slice(0, 80).map(({ element, tab }) => {
    const info = [descriptor(element)];
    if (tab) info.push('tabindex ' + tab);
    if (element.closest('[aria-hidden="true" i]')) info.push(t('보조기기에서 숨김'));
    if (element.closest('[aria-disabled="true" i]')) info.push(t('사용 불가로 안내됨'));
    return { label: nameOf(element), detail: info.join(' · '), selector: selectorOf(element) };
  });
  return { title, total: stops.length, items };
}
