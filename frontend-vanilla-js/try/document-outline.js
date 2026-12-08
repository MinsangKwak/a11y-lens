'use strict';
import { t } from '../lib/i18n.js';
// 현재 검사 문서의 구조를 DOM 순서로 수집한다. iframe 안에서 단독으로 실행할 수 있다.
export function collectOutline(doc) {
  const limit = 80;
  const section = (title) => ({ title, total: 0, items: [] });
  const headings = section(t('제목 구조'));
  const landmarks = section(t('랜드마크'));
  const images = section(t('이미지 대체 텍스트'));
  const sections = [headings, landmarks, images];
  if (!doc.body) return { sections };

  const normalize = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const concise = (value) => value.length > 160 ? value.slice(0, 159) + '…' : value;
  const landmarkNames = {
    banner: t('페이지 머리말'), navigation: t('탐색'), main: t('본문'), complementary: t('보조 콘텐츠'),
    contentinfo: t('페이지 바닥글'), search: t('검색'), form: t('양식'), region: t('영역'),
  };
  const nativeLandmarks = { nav: 'navigation', main: 'main', aside: 'complementary', search: 'search', section: 'region', form: 'form' };
  const sectioning = 'article,aside,main,nav,section,[role="article"],[role="complementary"],[role="main"],[role="navigation"],[role="region"]';
  const isExposed = (node) => {
    if (node.closest('[hidden],[inert],[aria-hidden="true" i]')) return false;
    for (let closed = node.closest('details:not([open])'); closed; closed = closed.parentElement?.closest('details:not([open])')) {
      if (node !== closed && !closed.querySelector(':scope > summary')?.contains(node)) return false;
    }
    const style = doc.defaultView.getComputedStyle(node);
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    if (style.display === 'contents') {
      const range = doc.createRange();
      range.selectNodeContents(node);
      return range.getClientRects().length > 0;
    }
    if (node.checkVisibility) return node.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true });
    return node.getClientRects().length > 0;
  };
  const contentName = (node) => {
    if (node.localName === 'img') return normalize(node.getAttribute('alt'));
    return normalize(node.innerText ?? node.textContent) ||
      normalize(node.querySelector('img[alt]')?.getAttribute('alt'));
  };
  const ariaName = (node) => {
    const ids = normalize(node.getAttribute('aria-labelledby'));
    const text = ids && ids.split(' ').map((id) => doc.getElementById(id)).filter(Boolean)
      .map((ref) => normalize(ref.getAttribute('aria-label')) || contentName(ref)).filter(Boolean).join(' ');
    if (text) return { text, from: 'aria-labelledby' };
    const label = normalize(node.getAttribute('aria-label'));
    return label ? { text: label, from: 'aria-label' } : { text: '', from: '' };
  };
  const duplicates = new Set();
  const ids = new Set();
  for (const node of doc.querySelectorAll('[id]')) {
    if (ids.has(node.id)) duplicates.add(node.id);
    ids.add(node.id);
  }
  const paths = new WeakMap();
  const positions = new WeakMap();
  const pathOf = (node) => {
    if (paths.has(node)) return paths.get(node);
    const parts = [];
    let path = '';
    for (let curr = node; curr; curr = curr.parentElement) {
      if (paths.has(curr)) { path = paths.get(curr); break; }
      if (curr.id && curr.id.length <= 100 && !duplicates.has(curr.id)) { path = '#' + CSS.escape(curr.id); break; }
      const tag = CSS.escape(curr.localName);
      if (curr === doc.body) { path = 'body'; break; }
      const parent = curr.parentElement;
      if (!parent) break;
      if (!positions.has(curr)) {
        const byTag = new Map();
        for (const sibling of parent.children) {
          const index = (byTag.get(sibling.localName) ?? 0) + 1;
          byTag.set(sibling.localName, index);
          positions.set(sibling, index);
        }
      }
      parts.unshift(tag + ':nth-of-type(' + positions.get(curr) + ')');
      if (parts.length >= 40) return '';
    }
    path = [path, ...parts].filter(Boolean).join(' > ');
    paths.set(node, path);
    return path;
  };
  const append = (group, node, describe) => {
    group.total += 1;
    if (group.items.length >= limit) return;
    const { label, detail } = describe();
    group.items.push({ label: concise(label), detail: concise(detail), selector: pathOf(node) });
  };
  const candidates = 'h1,h2,h3,h4,h5,h6,header,nav,main,aside,footer,search,section,form,img,[role]';
  for (const node of doc.body.querySelectorAll(candidates)) {
    const tag = node.localName;
    const role = normalize(node.getAttribute('role')).toLowerCase().split(' ')[0];
    const nativeHeading = /^h[1-6]$/.test(tag);
    const heading = role === 'heading' || (!role && nativeHeading);
    let landmark = '';
    if (role) landmark = Object.hasOwn(landmarkNames, role) ? role : '';
    else if (tag === 'header' || tag === 'footer') {
      if (!node.parentElement?.closest(sectioning)) landmark = tag === 'header' ? 'banner' : 'contentinfo';
    } else {
      landmark = nativeLandmarks[tag] ?? '';
    }
    const image = tag === 'img' || role === 'img';
    if ((!heading && !landmark && !image) || !isExposed(node)) continue;

    if (heading) append(headings, node, () => {
      const level = normalize(node.getAttribute('aria-level')) || (nativeHeading ? tag.slice(1) : '');
      const levelText = /^[1-9]\d*$/.test(level) ? t('{level}단계', { level }) : level ? t('잘못된 수준 값') : t('수준 미지정');
      const label = ariaName(node).text || contentName(node) || normalize(node.getAttribute('title')) || t('이름 없는 제목');
      return { label, detail: levelText + ' · ' + (nativeHeading ? tag.toUpperCase() : 'role="heading"') };
    });
    if (landmark) {
      const name = ariaName(node).text || normalize(node.getAttribute('title'));
      if (name || Boolean(role) || (landmark !== 'region' && landmark !== 'form')) append(landmarks, node, () => ({
        label: name || landmarkNames[landmark], detail: (name ? landmarkNames[landmark] + ' · ' : '') + landmark,
      }));
    }
    if (image) append(images, node, () => {
      const alt = node.getAttribute('alt');
      const name = ariaName(node);
      const title = normalize(node.getAttribute('title')) || (tag === 'svg' ? normalize(node.querySelector('title')?.textContent) : '');
      const states = [];
      if (tag === 'img') states.push(alt === null ? t('alt 없음') : alt === '' ? t('빈 alt') : normalize(alt) ? t('alt 있음') : t('공백 alt'));
      else states.push('role="img"');
      if (name.from) states.push(t('{from} 이름', { from: name.from }));
      if (!name.text && !normalize(alt) && title) states.push(t('title 이름'));
      if (role === 'presentation' || role === 'none') states.push(t('표현용 역할'));
      if (name.text && normalize(alt) && name.text !== normalize(alt)) states.push(t('alt 문구 ‘{0}’', { 0: concise(normalize(alt)) }));
      return { label: name.text || normalize(alt) || title || t('이름 없는 이미지'), detail: states.join(' · ') };
    });
  }
  return { sections };
}
