'use strict';
import { t } from './i18n.js';
// 대상 탭에서 직접 호출할 수 있도록 이 함수 안에서만 문서를 만들고 직렬화한다.
export function captureRenderedPage() {
  const limit = 2_000_000;
  const started = performance.now();
  const tooLarge = () => new Error(t('화면이 너무 큽니다. 긴 목록이나 펼친 영역을 줄인 뒤 다시 저장해 주세요.'));
  if (!document.body) throw new Error(t('화면을 불러온 뒤 다시 시도해 주세요.'));

  const out = document.implementation.createHTMLDocument('');
  const meta = (attributes) => {
    const element = out.createElement('meta');
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    out.head.appendChild(element);
  };
  meta({ charset: 'utf-8' });
  meta({ 'http-equiv': 'Content-Security-Policy', content: "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" });
  meta({ name: 'a11y-lens-capture', content: 'rendered-v1' });
  meta({ name: 'a11y-lens-capture-limits', content: t('현재 DOM과 계산된 스타일. 외부 이미지·웹폰트, 가상 요소, Shadow DOM, 프레임 내부, 캔버스·벡터 도형, 입력값, 아직 불러오지 않은 콘텐츠는 제외.') });
  if (document.querySelector('head > title')) out.title = document.title;
  else out.head.querySelector('title').remove();

  const excluded = new Set('base canvas datalist embed fencedframe head iframe link meta noscript object optgroup option portal script source style template track'.split(' '));
  const htmlTags = new Set('a abbr address area article aside audio b bdi bdo blockquote br button caption cite code col colgroup data dd del details dfn dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend li main mark menu meter nav ol output p picture pre progress q rp rt ruby s samp section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul var video wbr'.split(' '));
  const attributes = 'lang dir role alt title tabindex type scope colspan rowspan headers for open multiple required disabled readonly controls aria-label aria-labelledby aria-describedby aria-details aria-errormessage aria-controls aria-owns aria-activedescendant aria-hidden aria-level aria-haspopup aria-expanded aria-current aria-disabled aria-required aria-live aria-atomic aria-modal aria-orientation aria-multiline aria-invalid aria-roledescription'.split(' ');
  const references = new Set('headers for aria-labelledby aria-describedby aria-details aria-errormessage aria-controls aria-owns aria-activedescendant'.split(' '));
  const ids = new Map();
  const identifier = (value) => {
    if (!ids.has(value)) ids.set(value, 'lens-id-' + (ids.size + 1));
    return ids.get(value);
  };
  const properties = 'display visibility opacity color background-color font-size font-weight font-style line-height letter-spacing text-align text-decoration-line white-space overflow-wrap direction writing-mode box-sizing margin padding border-width border-style border-color flex-direction flex-wrap align-items justify-content gap grid-template-columns grid-template-rows overflow position'.split(' ');
  const classFor = new Map();
  const rules = [];
  let nodes = 0;
  let characters = document.title.length;
  const count = (length) => {
    characters += length;
    if (characters > limit) throw tooLarge();
  };
  const paint = (original, copy, style) => {
    const declarations = out.createElement('span').style;
    for (const property of properties) declarations.setProperty(property, style.getPropertyValue(property));
    if (style.position !== 'static') declarations.setProperty('inset', style.getPropertyValue('inset'));
    if (style.position === 'absolute' || style.position === 'fixed' || ['img', 'svg', 'input', 'video', 'textarea'].includes(original.localName)) {
      declarations.width = style.width;
      declarations.height = style.height;
      declarations.clip = style.clip;
    }
    const generic = style.fontFamily.split(',').map((name) => name.trim()).find((name) => ['serif', 'sans-serif', 'monospace', 'system-ui', 'cursive', 'fantasy'].includes(name));
    if (generic) declarations.fontFamily = generic;
    // 배경 그림은 외부 요청 없이 명암비를 판단할 수 없는 배경으로 남긴다.
    if (style.backgroundImage !== 'none') declarations.backgroundImage = 'linear-gradient(transparent, transparent)';
    const css = declarations.cssText.replaceAll('<', '\\3c ');
    if (!classFor.has(css)) {
      const name = 'lens-style-' + classFor.size;
      classFor.set(css, name);
      rules.push('.' + name + '{' + css + '}');
      count(css.length + name.length + 3);
    }
    copy.setAttribute('class', classFor.get(css));
  };
  const copyAttributes = (original, copy) => {
    if (original.id) copy.id = identifier(original.id);
    for (const name of attributes) {
      if (!original.hasAttribute(name)) continue;
      const value = original.getAttribute(name);
      count(value.length);
      copy.setAttribute(name, references.has(name) ? value.trim().split(/\s+/).filter(Boolean).map(identifier).join(' ') : value);
    }
    // 선택·범위 위젯의 값은 지우되 필수 상태 속성이 있었는지는 보존한다.
    for (const name of ['aria-checked', 'aria-pressed', 'aria-selected']) {
      if (original.hasAttribute(name)) copy.setAttribute(name, 'false');
    }
    for (const name of ['aria-valuemin', 'aria-valuenow', 'aria-valuemax']) {
      if (original.hasAttribute(name)) copy.setAttribute(name, name === 'aria-valuemax' ? '100' : '0');
    }
    if ((original.localName === 'a' || original.localName === 'area') && original.hasAttribute('href')) copy.setAttribute('href', '#');
  };
  const svgNS = 'http://www.w3.org/2000/svg';
  const visit = (node, parent, depth, visible) => {
    if (++nodes > 25000 || depth > 150 || performance.now() - started > 5000) throw tooLarge();
    if (node.nodeType === 3) {
      if (visible) {
        count(node.length);
        parent.appendChild(out.createTextNode(node.data));
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.localName;
    if (excluded.has(tag) || node.hidden || (tag === 'input' && node.type === 'hidden')) return;
    const svg = node.namespaceURI === svgNS;
    if (svg && tag !== 'svg') return;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.contentVisibility === 'hidden') return;
    const copy = tag === 'body' ? out.body : svg ? out.createElementNS(svgNS, 'svg') : out.createElement(htmlTags.has(tag) ? tag : 'div');
    copyAttributes(node, copy);
    paint(node, copy, style);
    if (copy !== out.body) parent.appendChild(copy);
    if (svg) {
      for (const child of node.children) {
        if (++nodes > 25000) throw tooLarge();
        if (child.localName !== 'title' && child.localName !== 'desc') continue;
        const label = out.createElementNS(svgNS, child.localName);
        if (child.id) label.id = identifier(child.id);
        for (const text of child.childNodes) if (text.nodeType === 3) visit(text, label, depth + 1, true);
        copy.appendChild(label);
      }
      return;
    }
    if (['input', 'textarea', 'select', 'output'].includes(tag) || node.isContentEditable || ['textbox', 'searchbox'].includes(node.getAttribute('role')) || node.shadowRoot) return;
    for (const child of node.childNodes) {
      if (tag === 'details' && !node.open && (child.nodeType !== 1 || child.localName !== 'summary')) continue;
      visit(child, copy, depth + 1, style.visibility === 'visible');
    }
  };
  copyAttributes(document.documentElement, out.documentElement);
  paint(document.documentElement, out.documentElement, getComputedStyle(document.documentElement));
  visit(document.body, out.documentElement, 0, true);
  const sheet = out.createElement('style');
  sheet.textContent = rules.join('\n');
  out.head.appendChild(sheet);
  const html = '<!doctype html>\n' + out.documentElement.outerHTML;
  if (new Blob([html]).size > limit) throw tooLarge();
  return html;
}
