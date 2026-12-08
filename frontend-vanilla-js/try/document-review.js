'use strict';
import { $, el } from '/lib/dom.js';
import { t, portable } from '/lib/i18n.js';

const outlines = ['headings', 'landmarks', 'images'];
const PAGE_SIZE = 10;
// 같은 수집 함수에 다른 기준을 넘기는 항목. 터치 대상은 작은 조작 대상과 같은 측정에 44px 을 쓴다
const ARGS = { touch: 44 };
const HELP = {
  targets: t('너비 또는 높이가 24 CSS px보다 작은 요소를 표시합니다. 주변 대상과의 간격, 문장 속 링크인지, 같은 기능을 하는 다른 대상이 있는지 확인하세요.'),
  touch: t('너비 또는 높이가 44 CSS px보다 작은 요소를 표시합니다. 미리보기 위의 "화면 폭 320px"을 켜면 좁은 화면의 배치로 다시 잽니다. 44px은 WCAG 2.5.5(AAA)의 권장 크기이고, AA 기준은 "작은 클릭·터치 대상"의 24px입니다.'),
  tables: t('표의 이름과 제목 셀 연결을 살펴보세요. 데이터 셀을 스크린리더로 이동하며 올바른 머리글이 함께 읽히는지도 확인하세요.'),
  focus: t('Tab 키로 이동하는 순서를 문서에서 읽어 번호를 붙입니다. "미리보기에 번호 표시"를 켜면 화면 위에서 흐름을 볼 수 있습니다. 스크립트가 바꾸는 초점 이동은 원래 화면에서 확인하세요.'),
  reading: t('스크린리더가 처음부터 읽을 때 만나는 순서를 역할과 이름으로 옮겼습니다. 실제 발화 문구는 스크린리더마다 다르고, CSS로 바꾼 시각 순서는 반영되지 않습니다.'),
  'alt-quality': t('대체 텍스트가 있지만 "image", "사진1", 파일 이름처럼 뜻을 전하지 못할 가능성이 큰 값을 고릅니다. 여기에 없다고 문구가 적절하다는 뜻은 아닙니다. 내용이 이미지에 맞는지는 사람이 확인합니다.'),
};
async function collector(kind) {
  if (kind === 'reading') return (await import('./reading-order.js')).collectReadingOrder;
  if (kind === 'alt-quality') return (await import('./alt-quality.js')).collectAltQuality;
  if (kind === 'touch') return (await import('./target-review.js')).collectSmallTargets;
  if (kind === 'tables') return (await import('./table-review.js')).collectTables;
  if (kind === 'targets') return (await import('./target-review.js')).collectSmallTargets;
  if (kind === 'forms') return (await import('./form-review.js')).collectForms;
  if (kind === 'focus') return (await import('./focus-order.js')).collectFocusOrder;
  return (await import('./document-outline.js')).collectOutline;
}

export function createDocumentReview(getFrame) {
  const panel = $('document-review');
  const kind = $('review-kind');
  const status = $('review-status');
  const list = $('review-items');
  let documentId = null;
  let revision = 0;
  let pending = null;
  let section = null;
  let page = 0;
  let timer;
  const marks = $('review-marks');
  let marked = false;
  const sendMarks = () => {
    marks.setAttribute('aria-pressed', String(marked));
    const frame = getFrame();
    if (documentId === null || !frame?.contentWindow) return;
    const first = page * PAGE_SIZE;
    // 번호는 목록에 보이는 번호와 같아야 한다. 지금 쪽의 항목만 그 번호로 그린다
    const selectors = marked && section ? section.items.map((item, index) => (index >= first && index < first + PAGE_SIZE ? item.selector : '')) : [];
    frame.contentWindow.postMessage({ type: 'review-mark', id: documentId, revision, selectors }, '*');
  };
  marks.addEventListener('click', () => {
    marked = !marked;
    if (!marked) $('review-location').textContent = t('미리보기의 번호를 지웠습니다.');
    sendMarks();
  });

  const draw = () => {
    list.replaceChildren();
    const first = page * PAGE_SIZE;
    const items = section.items.slice(first, first + PAGE_SIZE);
    list.start = first + 1;
    status.textContent = t('{title} {total}개{0}{1}', { title: section.title, total: section.total, 0: items.length ? t(' · {0}–{1}번째 표시', { 0: first + 1, 1: first + items.length }) : t(' · 이 화면에서 찾은 항목이 없습니다.'), 1: section.total > section.items.length ? t(' · 앞의 {length}개까지 살펴볼 수 있습니다.', { length: section.items.length }) : '' });
    for (const item of items) {
      const row = el('li');
      row.append(el('strong', '', item.label), el('p', 'detail', item.detail));
      if (item.selector) {
        row.append(el('code', 'sel', item.selector));
        const button = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('미리보기에서 찾기'));
        button.type = 'button';
        button.setAttribute('aria-label', t('{label} 미리보기에서 찾기', { label: item.label }));
        button.addEventListener('click', () => {
          $('review-location').textContent = '';
          getFrame().contentWindow.postMessage({ type: 'review-locate', id: documentId, revision, selector: item.selector }, '*');
        });
        row.append(button);
      }
      list.append(row);
    }
    $('review-pages').hidden = section.items.length <= PAGE_SIZE;
    $('review-prev').disabled = page === 0;
    $('review-next').disabled = first + PAGE_SIZE >= section.items.length;
    marks.hidden = !section.items.some((item) => item.selector);
    if (marked) sendMarks();
  };

  const clear = () => {
    if (marked) {
      marked = false;
      sendMarks();
    }
    marks.hidden = true;
    revision++;
    clearTimeout(timer);
    pending = null;
    section = null;
    page = 0;
    list.replaceChildren();
    status.textContent = '';
    $('review-location').textContent = '';
    $('review-pages').hidden = true;
  };

  const load = async () => {
    clear();
    if (!panel.open || documentId === null) return;
    const ticket = revision;
    const selected = kind.value;
    $('review-help').textContent = HELP[selected] ?? '';
    status.textContent = t('현재 화면에서 목록을 읽고 있습니다.');
    try {
      const read = await collector(selected);
      if (revision !== ticket) return;
      pending = { ticket };
      timer = setTimeout(() => {
        if (revision !== ticket) return;
        pending = null;
        status.textContent = t('목록을 읽는 시간이 초과되었습니다. 접었다가 다시 열어 주세요.');
      }, 8000);
      getFrame().contentWindow.postMessage({ type: 'review-read', id: documentId, revision: ticket, read: portable(read), arg: ARGS[selected], sectionIndex: outlines.indexOf(selected) }, '*');
    } catch {
      if (revision === ticket) status.textContent = t('검토 도구를 불러오지 못했습니다. 접었다가 다시 열어 주세요.');
    }
  };

  panel.addEventListener('toggle', load);
  kind.addEventListener('change', load);
  for (const [id, change] of [['review-prev', -1], ['review-next', 1]]) {
    $(id).addEventListener('click', () => {
      if (!section) return;
      page += change;
      $('review-location').textContent = '';
      draw();
      list.querySelector('button')?.focus();
    });
  }
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (event.source !== getFrame().contentWindow || documentId === null || !panel.open) return;
    if (data?.type === 'viewport-reviewed') {
      load();
      return;
    }
    if (data?.id !== documentId || data.revision !== revision) return;
    if (data.type === 'review-marked') {
      if (marked) $('review-location').textContent = data.count ? t('미리보기에 번호 {count}개를 표시했습니다. 목록의 번호와 같습니다.', { count: data.count }) : t('이 쪽의 항목은 미리보기에서 위치를 찾을 수 없습니다.');
      return;
    }
    if (data.type === 'review-located') {
      $('review-location').textContent = data.found ? t('미리보기에 해당 위치를 표시했습니다.') : t('현재 미리보기에서 위치를 찾을 수 없습니다.');
      return;
    }
    if (data.type !== 'review-result' || pending?.ticket !== revision) return;
    clearTimeout(timer);
    pending = null;
    section = data.section;
    if (!section || !Array.isArray(section.items)) {
      status.textContent = t('이 화면의 목록을 읽을 수 없습니다. 원본에서 직접 확인해 주세요.');
      return;
    }
    draw();
  });

  return {
    reset() {
      documentId = null;
      panel.open = false;
      panel.hidden = true;
      clear();
    },
    enable(id) {
      documentId = id;
      panel.hidden = false;
    },
  };
}
