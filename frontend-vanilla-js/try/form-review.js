'use strict';
import { t } from '../lib/i18n.js';
// 검사 프레임에서 단독 실행하므로 외부 함수나 DOM 상태를 참조하지 않는다.
export function collectForms(doc) {
  const section = { title: t('폼 입력 항목'), total: 0, items: [] };
  if (!doc.body) return section;
  const roles = new Set(['textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'listbox', 'button']);
  const controlSelector = 'input, textarea, select, output, option, [contenteditable]:not([contenteditable="false" i]), [role="textbox" i], [role="searchbox" i], [role="combobox" i], [role="spinbutton" i]';
  const normalize = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const concise = (value) => value.length > 120 ? value.slice(0, 119) + '…' : value;

  // 레이블이나 설명에 중첩된 입력 요소의 값과 편집 가능한 본문은 읽지 않는다.
  const safeText = (root) => {
    if (!root || root.closest(controlSelector)) return '';
    if (root.localName === 'img') return concise(normalize(root.getAttribute('alt')));
    const fragments = [];
    let length = 0;
    const walker = doc.createTreeWalker(root, 5, {
      acceptNode(node) {
        if (node.nodeType === 1 && node.matches(controlSelector + ', script, style, template, noscript')) return 2;
        return 1;
      },
    });
    for (let node = walker.nextNode(); node && length < 180; node = walker.nextNode()) {
      const part = node.nodeType === 3 ? normalize(node.data) : node.localName === 'img' ? normalize(node.getAttribute('alt')) : '';
      if (part) { fragments.push(part); length += part.length; }
    }
    return concise(fragments.join(' '));
  };

  const inClosedContent = (node) => {
    for (let closed = node.closest('details:not([open])'); closed; closed = closed.parentElement?.closest('details:not([open])')) {
      if (!closed.querySelector(':scope > summary')?.contains(node)) return true;
    }
    return false;
  };

  const fromIds = (field, attribute) => {
    const ids = normalize(field.getAttribute(attribute)).split(' ').filter(Boolean);
    let missing = false;
    const names = [];
    for (const id of new Set(ids.slice(0, 64))) {
      const target = doc.getElementById(id);
      if (!target) missing = true;
      else {
        const name = safeText(target);
        if (name) names.push(name);
      }
    }
    return { present: ids.length > 0, text: concise(names.join(' ')), missing };
  };

  // 선택자에는 페이지의 ID, 클래스, 사용자 입력을 넣지 않는다.
  const positions = new WeakMap();
  const pathOf = (field) => {
    const path = [];
    for (let node = field; node && node !== doc.body; node = node.parentElement) {
      const parent = node.parentElement;
      if (!positions.has(node)) {
        let index = 0;
        for (const sibling of parent.children) positions.set(sibling, ++index);
      }
      const tag = /^[a-z][a-z0-9-]*$/.test(node.localName) ? node.localName : '*';
      path.unshift(tag + ':nth-child(' + positions.get(node) + ')');
    }
    return ['body', ...path].join(' > ');
  };

  for (const field of doc.body.querySelectorAll('input,textarea,select,button,[role]')) {
    const tag = field.localName;
    const role = normalize(field.getAttribute('role')).toLowerCase().split(' ')[0];
    const native = ['input', 'textarea', 'select', 'button'].includes(tag);
    if ((!native && !roles.has(role)) || (tag === 'input' && field.type === 'hidden') || field.closest('[hidden], [inert], [aria-hidden="true" i]') || inClosedContent(field)) continue;
    if (doc.defaultView) {
      const style = doc.defaultView.getComputedStyle(field);
      if (!field.getClientRects().length || style.visibility === 'hidden' || style.visibility === 'collapse') continue;
    }
    section.total += 1;
    if (section.items.length >= 80) continue;

    const detail = [tag === 'input' ? 'input (' + field.type + ')' : native ? tag : 'role=' + role];
    const refs = fromIds(field, 'aria-labelledby');
    const labels = Array.from(field.labels || [], safeText).filter(Boolean);
    const sources = [
      ['aria-labelledby', refs.text],
      ['aria-label', normalize(field.getAttribute('aria-label'))],
      [t('연결된 label'), concise(labels.join(' '))],
    ];
    if (tag === 'input' && field.type === 'image') sources.push(['alt', normalize(field.getAttribute('alt'))]);
    if (tag === 'button' || role === 'button') sources.push([t('버튼 문구'), safeText(field)]);
    sources.push(['title', normalize(field.getAttribute('title'))]);
    const source = sources.find((entry) => entry[1]);
    let label = source ? concise(source[1]) : t('이름 없음');
    if (source) detail.push(source[0]);
    if (labels.length && source?.[0] !== t('연결된 label')) detail.push(t('연결된 label 있음'));
    if (refs.present && !refs.text) detail.push(t('aria-labelledby 이름 확인 필요'));
    if (refs.missing) detail.push(t('aria-labelledby 연결 누락'));
    if (!source && tag === 'input' && ['submit', 'reset', 'button'].includes(field.type)) {
      label = t('입력 버튼');
      detail.push(t('value 문구는 수집하지 않음'));
    } else if (!source && normalize(field.getAttribute('placeholder'))) {
      label = t('placeholder에만 의존');
      detail.push(t('표시 레이블 확인 필요'));
    }

    const description = fromIds(field, 'aria-describedby');
    if (description.present) {
      detail.push(description.text ? t('설명 · {text}', { text: description.text }) : t('aria-describedby 설명 확인 필요'));
      if (description.missing) detail.push(t('aria-describedby 연결 누락'));
    }
    if (field.hasAttribute('required') || field.getAttribute('aria-required')?.toLowerCase() === 'true') detail.push(t('필수'));
    const invalid = normalize(field.getAttribute('aria-invalid')).toLowerCase();
    if (invalid && invalid !== 'false') detail.push(['grammar', 'spelling'].includes(invalid) ? 'aria-invalid · ' + invalid : t('aria-invalid 오류 표시'));
    if (invalid === 'false') detail.push('aria-invalid · false');
    section.items.push({ label, detail: detail.join(' · '), selector: pathOf(field) });
  }
  return section;
}
