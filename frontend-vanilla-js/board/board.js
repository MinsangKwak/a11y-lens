'use strict';
// 개선 보드. 검사에서 걸린 자리를 줄로 옮겨 담당자와 상태를 붙인다. 이 브라우저에만 남는다
import { $, el, copyText, download } from '/lib/dom.js';
import { currentWork } from '/lib/work.js';
import { read, write, KEYS } from '/lib/store.js';
import { boardItems, mergeBoard, boardMarkdown, boardCsv, BOARD_STATES, BOARD_MAX } from '/lib/board.js';
import { t, localPath } from '/lib/i18n.js';

const status = $('board-status');
let items = mergeBoard([], read(KEYS.board, [])).items;
const save = () => write(KEYS.board, items);

const render = () => {
  const query = $('board-query').value.trim().toLocaleLowerCase('ko-KR');
  const filter = $('board-filter').value;
  const shown = items.filter((item) => (filter === 'all' || item.state === filter)
    && [item.source, item.what, item.rule, item.assignee].join(' ').toLocaleLowerCase('ko-KR').includes(query));
  const body = $('board-rows');
  body.replaceChildren();
  for (const item of shown) {
    const row = el('tr');
    row.append(el('td', '', item.source));
    const what = el('td', '', t(item.what));
    if (item.rule) what.append(el('br'), el('code', '', item.rule));
    row.append(what);
    const where = el('td');
    where.append(el('code', '', item.selector || t('원본 결과에서 위치 확인')));
    row.append(where);
    const name = `${t(item.what)} ${item.selector}`.trim();
    const who = el('input', 'kms-input');
    who.type = 'text';
    who.maxLength = 40;
    who.value = item.assignee;
    who.autocomplete = 'off';
    who.setAttribute('aria-label', t('{name} 담당자', { name }));
    who.addEventListener('change', () => {
      item.assignee = who.value.trim().slice(0, 40);
      status.textContent = save() ? t('담당자를 적었습니다.') : t('브라우저 저장 공간이 막혀 있어 남기지 못했습니다.');
    });
    const whoCell = el('td');
    whoCell.append(who);
    row.append(whoCell);
    const state = el('select', 'kms-input kms-input--select');
    state.setAttribute('aria-label', t('{name} 상태', { name }));
    for (const [value, label] of Object.entries(BOARD_STATES)) {
      const option = el('option', '', label);
      option.value = value;
      state.append(option);
    }
    state.value = item.state;
    state.addEventListener('change', () => {
      item.state = state.value;
      status.textContent = save() ? t('상태를 {0}(으)로 바꿨습니다.', { 0: BOARD_STATES[item.state] }) : t('브라우저 저장 공간이 막혀 있어 남기지 못했습니다.');
    });
    const stateCell = el('td');
    stateCell.append(state);
    row.append(stateCell);
    const dropCell = el('td');
    const drop = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('빼기'));
    drop.type = 'button';
    drop.setAttribute('aria-label', t('{name} 보드에서 빼기', { name }));
    drop.addEventListener('click', () => {
      items = items.filter((other) => other !== item);
      save();
      render();
      status.textContent = t('한 줄을 뺐습니다.');
      $('board-query').focus();
    });
    dropCell.append(drop);
    row.append(dropCell);
    body.append(row);
  }
  $('board-empty').hidden = shown.length > 0;
  document.querySelector('.board-table').hidden = !shown.length;
  $('board-empty-title').textContent = items.length ? t('조건에 맞는 항목이 없습니다.') : t('보드가 비어 있습니다.');
  for (const id of ['board-clear', 'board-md', 'board-csv']) $(id).disabled = !items.length;
  return shown.length;
};

const count = () => {
  const by = (state) => items.filter((item) => item.state === state).length;
  return t('전체 {length}줄 · 할 일 {0} · 진행 중 {1} · 완료 {2}', { length: items.length, 0: by('todo'), 1: by('doing'), 2: by('done') });
};

// 검사 화면에서 넘어왔으면 같은 탭의 결과를 옮겨 담는다. 이미 있는 줄은 담당자와 상태를 그대로 둔다
let note = '';
if (new URLSearchParams(location.search).get('import') === '1') {
  const work = currentWork();
  if (work) {
    const merged = mergeBoard(items, boardItems(work.report));
    items = merged.items;
    note = !save() ? t('브라우저 저장 공간이 막혀 있어 보드에 남기지 못했습니다. ') : merged.added ? t('{added}줄을 보드에 더했습니다. ', { added: merged.added }) : t('새로 더할 항목이 없습니다. ');
    if (merged.dropped) note += t('보드는 {BOARD_MAX}줄까지 남아 {dropped}줄은 담지 못했습니다. ', { BOARD_MAX, dropped: merged.dropped });
  } else {
    note = t('이 탭에 남은 검사 결과가 없어 옮길 항목이 없습니다. ');
  }
  history.replaceState(null, '', localPath('/board/'));
}
render();
status.textContent = note + count();

$('board-query').addEventListener('input', () => { render(); status.textContent = count(); });
$('board-filter').addEventListener('change', () => { render(); status.textContent = count(); });
const confirming = (on) => {
  $('board-confirm').hidden = !on;
  (on ? $('board-clear-yes') : $('board-clear')).focus();
};
$('board-clear').addEventListener('click', () => confirming(true));
$('board-clear-no').addEventListener('click', () => confirming(false));
$('board-clear-yes').addEventListener('click', () => {
  items = [];
  const ok = save();
  confirming(false);
  render();
  $('board-query').focus();
  status.textContent = ok ? t('보드를 비웠습니다.') : t('브라우저가 기록 삭제를 막고 있습니다. 브라우저의 사이트 데이터 설정을 확인해 주세요.');
});
$('board-md').addEventListener('click', () => copyText(boardMarkdown(items), status, t('Markdown 표를 복사했습니다.')));
$('board-csv').addEventListener('click', () => {
  download('a11y-lens-board.csv', boardCsv(items), 'text/csv;charset=utf-8');
  status.textContent = t('CSV 파일을 받았습니다.');
});
