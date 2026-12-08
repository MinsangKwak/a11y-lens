'use strict';
import { t } from '../lib/i18n.js';
// 프레임 안에서만 실행한다. 원본 사이트 대신 현재 검사한 문서의 계산된 배치를 읽는다.
function createViewportProbe() {
  let sheet = null;
  let inlineStyles = new Map();
  const spacing = { 'line-height': '1.5', 'letter-spacing': '0.12em', 'word-spacing': '0.16em' };
  const paragraph = 'margin-block-end';
  const restore = () => {
    sheet?.remove();
    sheet = null;
    for (const [element, previous] of inlineStyles) {
      if (element.isConnected) element.setAttribute('style', previous);
    }
    inlineStyles = new Map();
  };
  const apply = () => {
    if (sheet?.isConnected) return;
    restore();
    sheet = document.createElement('style');
    sheet.textContent = '@layer lensTextSpacing { * { line-height:1.5 !important;letter-spacing:.12em !important;word-spacing:.16em !important } p { margin-block-end:2em !important } }';
    document.head.prepend(sheet);
    if (!sheet.sheet?.cssRules.length) {
      restore();
      throw new Error('spacing');
    }
    for (const element of document.querySelectorAll('[style]')) {
      const style = element.style;
      if (!style) continue;
      // 인라인 중요 선언이 있는 속성만 바꾸고 기존 style 원문은 복원할 때 그대로 돌린다.
      for (const [name, value] of Object.entries(spacing)) {
        if (style.getPropertyPriority(name) !== 'important') continue;
        if (!inlineStyles.has(element)) inlineStyles.set(element, element.getAttribute('style'));
        style.setProperty(name, value, 'important');
      }
      if (element.localName === 'p' && ['margin', 'margin-block', paragraph, 'margin-bottom', 'margin-top', 'margin-left', 'margin-right'].some((name) => style.getPropertyPriority(name) === 'important')) {
        if (!inlineStyles.has(element)) inlineStyles.set(element, element.getAttribute('style'));
        style.removeProperty(paragraph);
        style.setProperty(paragraph, '2em', 'important');
      }
    }
  };
  return (withSpacing) => {
    if (!document.body || !document.head) throw new Error('preview');
    if (withSpacing) apply();
    else restore();
    const layoutWidth = window.innerWidth;
    const root = document.scrollingElement || document.documentElement;
    const visibleWidth = document.documentElement.clientWidth || layoutWidth;
    const documentWidth = root.scrollWidth;
    if (!layoutWidth || !visibleWidth || !documentWidth) throw new Error('preview');
    const overflow = Math.max(0, documentWidth - visibleWidth);
    const examples = [];
    let truncated = false;
    if (overflow > 0) {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      const pageLeft = window.scrollX;
      let seen = 0;
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (++seen > 3500 || examples.length === 5) { truncated = true; break; }
        const rect = node.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const extra = Math.ceil(Math.max(rect.right + pageLeft - visibleWidth, -rect.left - pageLeft, 0));
        if (!extra || getComputedStyle(node).visibility !== 'visible') continue;
        let container = node.parentElement;
        while (container && container !== document.body && container !== document.documentElement && getComputedStyle(container).overflowX === 'visible') container = container.parentElement;
        if (container && container !== document.body && container !== document.documentElement) continue;
        const tag = node.localName;
        const label = tag + (node.id ? '#' + node.id.slice(0, 64) : '');
        examples.push({ label, extra, twoDimensional: Boolean(node.closest('table, svg, canvas, video')) });
      }
    }
    const snapshot = Boolean(document.head.querySelector('meta[name="a11y-lens-capture"][content="rendered-v1"]'));
    return { layoutWidth, visibleWidth, documentWidth, overflow, spacing: Boolean(withSpacing), examples, truncated, snapshot };
  };
}

export function createViewportReview(host, getFrame) {
  const node = (tag, text) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    return element;
  };
  const button = (text) => {
    const element = node('button', text);
    element.type = 'button';
    element.className = 'kms-btn kms-btn--secondary';
    return element;
  };
  const details = node('details');
  details.className = 'kms-accordion__item';
  const summary = node('summary');
  summary.className = 'kms-accordion__trigger';
  const icon = node('span');
  icon.className = 'kms-accordion__icon';
  icon.setAttribute('aria-hidden', 'true');
  summary.append(node('span', t('화면 폭과 텍스트 간격 점검')), icon);
  const note = node('p', t('320px에서 내용을 양옆으로 밀어야 하는지, 간격을 넓혔을 때 글자가 잘리거나 겹치는지 미리보기에서 확인하세요.'));
  const controls = node('div');
  controls.className = 'viewport-actions';
  const narrow = button(t('화면 폭 320px'));
  const spacing = button(t('텍스트 간격 확대'));
  const measure = button(t('다시 측정'));
  const original = button(t('원래대로'));
  const values = node('p', t('줄 높이 1.5배, 문단 뒤 2em, 자간 0.12em, 단어 간격 0.16em을 적용합니다.'));
  values.className = 'hint';
  const status = node('p');
  status.setAttribute('role', 'status');
  const examples = node('ul');
  controls.append(narrow, spacing, measure, original);
  details.append(summary, note, controls, values, status, examples);
  host.replaceChildren(details);
  host.hidden = true;
  let available = false;
  let waiting = null;
  let result = null;
  let selectedWidth = false;
  let selectedSpacing = false;
  let nextId = 0;
  const paint = () => {
    narrow.setAttribute('aria-pressed', String(selectedWidth));
    spacing.setAttribute('aria-pressed', String(selectedSpacing));
  };
  const dropPending = () => {
    if (waiting) clearTimeout(waiting.timer);
    waiting = null;
    result = null;
    examples.replaceChildren();
  };
  const send = (frame, id, spaced) => {
    frame.contentWindow.postMessage({ type: 'viewport-review', id, spacing: spaced, probe: createViewportProbe.toString() }, '*');
  };
  const show = (frame, restored) => {
    if (!available || !frame?.contentWindow || frame.hidden) return;
    dropPending();
    paint();
    frame.classList.toggle('viewport-review-narrow', selectedWidth);
    // 적용한 프레임 너비를 먼저 레이아웃에 반영하고 그 프레임 안에서 실측한다.
    frame.getBoundingClientRect();
    const id = ++nextId;
    const timer = setTimeout(() => {
      if (waiting?.id !== id) return;
      dropPending();
      status.textContent = t('미리보기의 크기를 측정하지 못했습니다. 원래대로 돌리거나 다시 측정하세요.');
    }, 3500);
    waiting = { id, frame, timer, restored };
    status.textContent = t('미리보기를 측정하고 있습니다.');
    send(frame, id, selectedSpacing);
  };
  window.addEventListener('message', (event) => {
    if (!available || !waiting || event.source !== waiting.frame.contentWindow || waiting.frame !== getFrame()) return;
    const message = event.data;
    if (message?.type !== 'viewport-reviewed' || message.id !== waiting.id) return;
    const restored = waiting.restored;
    dropPending();
    const data = message.values;
    if (message.error || !data || !Number.isFinite(data.overflow) || !Array.isArray(data.examples)) {
      status.textContent = t('이 미리보기에서 측정값을 읽을 수 없습니다. 원래 화면에서 확인하세요.');
      return;
    }
    result = data;
    const width = t('미리보기 폭 {layoutWidth}px · 문서 너비 {documentWidth}px.', { layoutWidth: data.layoutWidth, documentWidth: data.documentWidth });
    const detail = data.overflow ? t(' 문서가 가로로 {overflow}px 넘칩니다.', { overflow: data.overflow }) : t(' 문서 전체의 가로 넘침은 없습니다.');
    status.textContent = (restored ? t('원래 너비와 간격을 복원했습니다. ') : '') + width + detail + (selectedSpacing ? t(' 확대한 텍스트의 잘림과 겹침은 직접 확인하세요.') : '') + (data.snapshot ? t(' 저장한 화면에는 원래 사이트의 반응형 스타일이 빠질 수 있습니다.') : '');
    for (const item of data.examples) {
      const hint = item.twoDimensional ? t(' · 두 방향으로 봐야 하는 자료인지 확인') : '';
      examples.append(node('li', t('{label} · 화면 경계에서 {extra}px{hint}', { label: item.label, extra: item.extra, hint })));
    }
    if (data.truncated) examples.append(node('li', t('대표 요소만 표시했습니다.')));
  });
  narrow.addEventListener('click', () => { selectedWidth = !selectedWidth; show(getFrame(), false); });
  spacing.addEventListener('click', () => { selectedSpacing = !selectedSpacing; show(getFrame(), false); });
  measure.addEventListener('click', () => show(getFrame(), false));
  original.addEventListener('click', () => {
    selectedWidth = selectedSpacing = false;
    show(getFrame(), true);
  });
  paint();
  return {
    enable() { available = true; host.hidden = false; },
    reset() {
      const frame = getFrame();
      if (available && frame?.contentWindow) {
        frame.classList.remove('viewport-review-narrow');
        if (selectedSpacing || waiting || result?.spacing) send(frame, ++nextId, false);
      }
      available = selectedWidth = selectedSpacing = false;
      dropPending();
      paint();
      details.open = false;
      host.hidden = true;
      status.textContent = '';
    },
    current() { return result; },
  };
}
