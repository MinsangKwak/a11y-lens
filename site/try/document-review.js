import { $, el } from '/lib/dom.js';

const outlines = ['headings', 'landmarks', 'images'];
const PAGE_SIZE = 10;
async function collector(kind) {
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

  const draw = () => {
    list.replaceChildren();
    const first = page * PAGE_SIZE;
    const items = section.items.slice(first, first + PAGE_SIZE);
    list.start = first + 1;
    status.textContent = section.title + ' ' + section.total + '개' + (items.length ? ' · ' + (first + 1) + '–' + (first + items.length) + '번째 표시' : ' · 이 화면에서 찾은 항목이 없습니다.') + (section.total > section.items.length ? ' · 앞의 ' + section.items.length + '개까지 살펴볼 수 있습니다.' : '');
    for (const item of items) {
      const row = el('li');
      row.append(el('strong', '', item.label), el('p', 'detail', item.detail));
      if (item.selector) {
        row.append(el('code', 'sel', item.selector));
        const button = el('button', 'small secondary', '미리보기에서 찾기');
        button.type = 'button';
        button.setAttribute('aria-label', item.label + ' 미리보기에서 찾기');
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
  };

  const clear = () => {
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
    $('review-help').textContent = selected === 'targets'
      ? '너비 또는 높이가 24 CSS px보다 작은 요소를 표시합니다. 주변 대상과의 간격, 문장 속 링크인지, 같은 기능을 하는 다른 대상이 있는지 확인하세요.'
      : selected === 'tables' ? '표의 이름과 제목 셀 연결을 살펴보세요. 데이터 셀을 스크린리더로 이동하며 올바른 머리글이 함께 읽히는지도 확인하세요.' : '';
    status.textContent = '현재 화면에서 목록을 읽고 있습니다.';
    try {
      const read = await collector(selected);
      if (revision !== ticket) return;
      pending = { ticket };
      timer = setTimeout(() => {
        if (revision !== ticket) return;
        pending = null;
        status.textContent = '목록을 읽는 시간이 초과되었습니다. 접었다가 다시 열어 주세요.';
      }, 8000);
      getFrame().contentWindow.postMessage({ type: 'review-read', id: documentId, revision: ticket, read: read.toString(), sectionIndex: outlines.indexOf(selected) }, '*');
    } catch {
      if (revision === ticket) status.textContent = '검토 도구를 불러오지 못했습니다. 접었다가 다시 열어 주세요.';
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
    if (data.type === 'review-located') {
      $('review-location').textContent = data.found ? '미리보기에 해당 위치를 표시했습니다.' : '현재 미리보기에서 위치를 찾을 수 없습니다.';
      return;
    }
    if (data.type !== 'review-result' || pending?.ticket !== revision) return;
    clearTimeout(timer);
    pending = null;
    section = data.section;
    if (!section || !Array.isArray(section.items)) {
      status.textContent = '이 화면의 목록을 읽을 수 없습니다. 원본에서 직접 확인해 주세요.';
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
