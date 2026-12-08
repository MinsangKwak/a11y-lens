'use strict';
import { t } from '../lib/i18n.js';
// 검사한 문서에서 표 자체의 구조만 수집한다. 셀의 데이터와 입력값은 읽지 않는다.
export function collectTables(doc) {
  const result = { title: t('데이터 표 구조'), total: 0, items: [] };
  if (!doc.body) return result;
  const tableSelector = 'table,[role="table" i],[role="grid" i],[role="treegrid" i]';
  const cellSelector = 'th,td,[role="cell" i],[role="gridcell" i],[role="rowheader" i],[role="columnheader" i]';
  const privateText = cellSelector + ',input,select,textarea,option,output,[contenteditable]:not([contenteditable="false" i]),[role="textbox" i],[role="searchbox" i],[role="combobox" i]';
  const normalize = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const brief = (text) => text.length > 120 ? text.slice(0, 119) + '…' : text;
  const roleOf = (node) => normalize(node.getAttribute('role')).toLowerCase().split(' ')[0];
  const inClosedContent = (node) => {
    for (let closed = node.closest('details:not([open])'); closed; closed = closed.parentElement?.closest('details:not([open])')) {
      if (!closed.querySelector(':scope > summary')?.contains(node)) return true;
    }
    return false;
  };
  const isExposed = (node) => {
    if (node.closest('[hidden],[inert],[aria-hidden="true" i]') || inClosedContent(node)) return false;
    if (!doc.defaultView) return true;
    const style = doc.defaultView.getComputedStyle(node);
    return node.getClientRects().length > 0 && style.visibility !== 'hidden' && style.visibility !== 'collapse';
  };
  const nameText = (node) => {
    if (!node || node.matches(privateText)) return '';
    const text = [];
    const walker = doc.createTreeWalker(node, 5, {
      acceptNode(child) {
        if (child.nodeType === 1 && child.matches(privateText + ',script,style,template,noscript,' + tableSelector)) return 2;
        return 1;
      },
    });
    let length = 0;
    for (let child = walker.nextNode(); child && length < 160; child = walker.nextNode()) {
      const part = child.nodeType === 3 ? normalize(child.data) : child.localName === 'img' ? normalize(child.getAttribute('alt')) : '';
      if (part) { text.push(part); length += part.length; }
    }
    return brief(text.join(' '));
  };
  const pathOf = (node) => {
    const parts = [];
    for (let current = node; current && current !== doc.body; current = current.parentElement) {
      let n = 1;
      for (let prev = current.previousElementSibling; prev; prev = prev.previousElementSibling) n++;
      parts.unshift(':nth-child(' + n + ')');
    }
    return ['body', ...parts].join(' > ');
  };
  let byId;
  const uniqueNode = (id) => {
    if (!byId) {
      byId = new Map();
      for (const node of doc.querySelectorAll('[id]')) byId.set(node.id, byId.has(node.id) ? null : node);
    }
    return byId.get(id);
  };
  const sections = new Map();
  for (const table of doc.body.querySelectorAll(tableSelector)) {
    if (!isExposed(table)) continue;
    result.total++;
    if (sections.size < 80) sections.set(table, { rows: 0, cells: 0, th: 0, scoped: 0, unscoped: 0, badScope: 0, roleHeaders: 0, mapped: 0, unresolved: 0, spans: 0 });
  }
  if (!sections.size) return result;

  for (const node of doc.body.querySelectorAll('tr,[role="row" i],' + cellSelector)) {
    const table = node.closest(tableSelector);
    const stats = sections.get(table);
    if (!stats) continue;
    const role = roleOf(node);
    if (node.localName === 'tr' || role === 'row') { stats.rows++; continue; }
    stats.cells++;
    if (node.localName === 'th') {
      stats.th++;
      const scope = normalize(node.getAttribute('scope')).toLowerCase();
      if (!scope) stats.unscoped++;
      else if (['row', 'col', 'rowgroup', 'colgroup'].includes(scope)) stats.scoped++;
      else stats.badScope++;
    } else if (role === 'rowheader' || role === 'columnheader') stats.roleHeaders++;
    if (node.matches('[rowspan],[colspan],[aria-rowspan],[aria-colspan]')) stats.spans++;
    if (!node.hasAttribute('headers')) continue;
    stats.mapped++;
    const tokens = normalize(node.getAttribute('headers')).split(' ');
    if (tokens.some((token) => {
      const header = token ? uniqueNode(token) : null;
      return !header || header === node || header.localName !== 'th' || header.closest(tableSelector) !== table;
    })) stats.unresolved++;
  }
  for (const [table, s] of sections) {
    const role = roleOf(table);
    const details = [role === 'none' || role === 'presentation' ? t('레이아웃 용도 선언 (role={role})', { role }) : role ? 'role=' + role : t('HTML 표')];
    const caption = table.localName === 'table' ? table.caption : null;
    const captionText = nameText(caption);
    const refs = normalize(table.getAttribute('aria-labelledby')).split(' ').filter(Boolean);
    const linked = [];
    let missing = false;
    let protectedName = false;
    for (const id of new Set(refs)) {
      const node = uniqueNode(id);
      if (!node) missing = true;
      else if (node.closest(privateText) && node !== caption) protectedName = true;
      else {
        const value = nameText(node);
        if (value) linked.push(value);
      }
    }
    let label = brief(linked.join(' '));
    if (protectedName) label = t('셀 또는 입력 요소를 참조한 이름');
    const aria = brief(normalize(table.getAttribute('aria-label')));
    const title = brief(normalize(table.getAttribute('title')));
    if (refs.length) details.push('aria-labelledby' + (missing ? t(' 연결 확인 필요') : t(' 참조')));
    if (!label && aria) { label = aria; details.push('aria-label'); }
    if (!label) label = captionText;
    if (!label && title) { label = title; details.push('title'); }
    if (table.localName === 'table') details.push(caption ? (captionText ? t('caption 있음') : t('빈 caption')) : t('caption 없음'));
    details.push(t('문서 행 {rows}개', { rows: s.rows }), t('셀 {cells}개 (헤더 포함)', { cells: s.cells }), t('th {th}개', { th: s.th }));
    if (s.scoped) details.push(t('scope 지정 {scoped}개', { scoped: s.scoped }));
    if (s.unscoped) details.push(t('scope 미지정 {unscoped}개', { unscoped: s.unscoped }));
    if (s.badScope) details.push(t('scope 값 확인 {badScope}개', { badScope: s.badScope }));
    if (s.roleHeaders) details.push(t('ARIA 헤더 {roleHeaders}개', { roleHeaders: s.roleHeaders }));
    if (s.mapped) details.push(t('headers 연결 표기 {mapped}개 셀', { mapped: s.mapped }));
    if (s.unresolved) details.push(t('headers 연결 확인 필요 {unresolved}개 셀', { unresolved: s.unresolved }));
    if (s.spans) details.push(t('행·열 범위 속성 {spans}개 셀', { spans: s.spans }));
    result.items.push({ label: label || t('이름을 확인할 표'), detail: details.join(' · '), selector: pathOf(table) });
  }
  return result;
}
