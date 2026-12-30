'use strict';
// 개선 보드. 검사에서 걸린 자리를 줄로 옮겨 담당자와 상태를 붙인다. 이 브라우저에만 남는다
import { $, el, tag, copyText, download } from '/lib/dom.js';
import { currentWork } from '/lib/work.js';
import { read, write, KEYS } from '/lib/store.js';
import { boardItems, mergeBoard, planTransfer, boardMarkdown, boardCsv, BOARD_STATES, BOARD_CHECKS, BOARD_MAX } from '/lib/board.js';
import { t } from '/lib/i18n.js';

const status = $('board-status');
let items = mergeBoard([], read(KEYS.board, [])).items;
const save = () => write(KEYS.board, items);

const count = () => {
  // 아무것도 없고 추린 조건도 없으면 건수만 적는다
  if (!items.length) return t('등록된 항목 0건');
  const by = (state) => items.filter((item) => item.state === state).length;
  return t('전체 {length}줄 · 할 일 {0} · 진행 중 {1} · 완료 {2}', { length: items.length, 0: by('todo'), 1: by('doing'), 2: by('done') });
};

// 찾기와 상태로 추린 목록. 화면에 보이는 줄과 "보이는 줄" 내보내기가 같은 목록을 쓴다
const shownItems = () => {
  const query = $('board-query').value.trim().toLocaleLowerCase('ko-KR');
  const filter = $('board-filter').value;
  return items.filter((item) => (filter === 'all' || item.state === filter)
    && [item.source, item.what, item.rule, item.assignee].join(' ').toLocaleLowerCase('ko-KR').includes(query));
};

// 내보내기는 범위와 형식을 따로 고른다. 범위는 지금 보이는 줄이 기본이고, 추린 목록과 전체가 다를 때만 고르는 칸을 보여 준다
const showScope = (shown) => {
  const narrowed = shown.length !== items.length;
  const range = $('board-range');
  if (!narrowed) range.value = 'shown';
  $('board-range-box').hidden = !narrowed;
  range.options[0].textContent = t('지금 보이는 {0}줄', { 0: shown.length });
  range.options[1].textContent = t('전체 {0}줄', { 0: items.length });
  const picked = range.value === 'all' ? items.length : shown.length;
  $('board-scope').textContent = narrowed
    ? t('전체 {total}줄 중 {shown}줄을 표시합니다. {picked}줄을 내보냅니다.', { total: items.length, shown: shown.length, picked })
    : t('전체 {total}줄을 내보냅니다.', { total: items.length });
  $('board-md').disabled = $('board-csv').disabled = !picked;
  // 빈 보드에는 찾기 · 상태 · 내보내기 · 비우기를 두지 않는다. 누를 수 있는 것은 예제와 새 검사뿐이다
  $('board-toolbar').hidden = $('board-export').hidden = $('board-manage').hidden = !items.length;
  $('board-empty').hidden = shown.length > 0;
  document.querySelector('.board-table').hidden = !shown.length;
  $('board-empty-title').textContent = items.length ? t('조건에 맞는 항목이 없습니다.') : t('보드가 비어 있습니다.');
  $('board-empty-note').hidden = items.length > 0;
  $('board-reset').hidden = !items.length;
  // 빈 보드에서는 다음에 할 일을 바로 누르게 한다. 이 탭에 보낼 결과가 있으면 그것부터 권한다
  const ready = items.length ? 0 : boardItems(currentWork()?.report ?? { findings: [] }).length;
  $('board-import').hidden = !ready;
  $('board-import').textContent = t('이 탭의 검사 결과 {0}건 보내기', { 0: ready });
  $('board-start').hidden = items.length > 0;
};

// 좁은 화면에서는 줄을 세로로 쌓으므로 칸마다 머리글 이름을 함께 적어 둔다
const cell = (label, ...children) => {
  const td = el('td');
  td.dataset.label = label;
  td.append(...children);
  return td;
};

const render = () => {
  const shown = shownItems();
  const body = $('board-rows');
  body.replaceChildren();
  for (const item of shown) {
    const row = el('tr');
    row.append(cell(t('화면'), item.source));
    const what = cell(t('확인할 사항'), t(item.what));
    if (item.rule) what.append(el('br'), el('code', '', item.rule));
    row.append(what);
    row.append(cell(t('위치'), el('code', '', item.selector || t('원본 결과에서 위치 확인'))));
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
    row.append(cell(t('담당자'), who));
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
      // 건수는 바로 고쳐 알린다. 줄은 고치던 사람이 그 줄을 떠날 때 걸러 낸다(아래 focusout)
      status.textContent = save() ? t('상태를 {0}(으)로 바꿨습니다.', { 0: BOARD_STATES[item.state] }) + ' ' + count() : t('브라우저 저장 공간이 막혀 있어 남기지 못했습니다.');
      showScope(shownItems());
    });
    row.append(cell(t('작업 상태'), state));
    // 재검사 판정은 검사가 적는다. 담당자가 '완료'로 적은 줄이 다시 걸리면 두 값이 함께 보인다
    const CHECK_TAG = { none: '', found: 'fail', missing: 'missing', pass: 'pass' };
    row.append(cell(t('재검사 판정'), tag(CHECK_TAG[item.check], BOARD_CHECKS[item.check])));
    // 상태를 바꿔 지금 조건에서 벗어난 줄은 초점이 그 줄을 떠난 뒤에 목록에서 뺀다. 고르는 도중에 줄이 사라지면 초점을 잃는다
    row.addEventListener('focusout', (event) => {
      if (row.contains(event.relatedTarget) || shownItems().includes(item)) return;
      row.remove();
      status.textContent = t('상태가 바뀐 줄을 지금 목록에서 뺐습니다.') + ' ' + count();
    });
    const drop = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('빼기'));
    drop.type = 'button';
    drop.setAttribute('aria-label', t('{name} 보드에서 빼기', { name }));
    drop.addEventListener('click', () => {
      items = items.filter((other) => other !== item);
      save();
      render();
      status.textContent = t('한 줄을 뺐습니다.') + ' ' + count();
      $('board-query').focus();
    });
    row.append(cell(t('빼기'), drop));
    body.append(row);
  }
  showScope(shown);
};

// 검사 화면에서 넘어왔으면 같은 탭의 결과를 옮겨 담는다. 이미 있는 줄은 담당자와 상태를 그대로 둔다
let note = '';
if (new URLSearchParams(location.search).get('import') === '1') {
  const work = currentWork();
  if (work) {
    const rows = boardItems(work.report);
    const plan = planTransfer({ visible: rows, all: rows, current: items });
    // 자리가 모자라면 일부만 넣지 않는다. 어느 줄을 뺄지는 사람이 정한다
    if (plan.overflow) {
      note = t('보드는 {BOARD_MAX}줄까지 남습니다. 새 항목 {fresh}줄 중 {fit}줄만 담을 수 있어 더하지 않았습니다. 보드를 내보내 정리하거나 결과 화면에서 보낼 항목을 추려 주세요. ', { BOARD_MAX, fresh: plan.fresh, fit: plan.additions.length });
    } else {
      const merged = mergeBoard(items, plan.additions);
      items = merged.items;
      note = !save() ? t('브라우저 저장 공간이 막혀 있어 보드에 남기지 못했습니다. ') : merged.added ? t('{added}줄을 보드에 더했습니다. ', { added: merged.added }) : t('새로 더할 항목이 없습니다. ');
    }
  } else {
    note = t('이 탭에 남은 검사 결과가 없어 옮길 항목이 없습니다. ');
  }
  history.replaceState(null, '', '/board/');
}
render();
status.textContent = note + count();

// 조건을 바꾸면 내보낼 범위도 지금 보이는 줄로 되돌린다
const narrow = () => {
  $('board-range').value = 'shown';
  render();
  status.textContent = count();
};
$('board-query').addEventListener('input', narrow);
$('board-filter').addEventListener('change', narrow);
$('board-range').addEventListener('change', () => showScope(shownItems()));
$('board-reset').addEventListener('click', () => {
  $('board-query').value = '';
  $('board-filter').value = 'all';
  narrow();
  $('board-query').focus();
});
// 지우는 확인은 취소에 먼저 초점을 둔다. Enter 를 잇달아 눌러도 지워지지 않는다
const confirming = (on) => {
  $('board-confirm').hidden = !on;
  (on ? $('board-clear-no') : $('board-clear')).focus();
};
$('board-clear').addEventListener('click', () => confirming(true));
$('board-clear-no').addEventListener('click', () => confirming(false));
$('board-clear-yes').addEventListener('click', () => {
  items = [];
  const ok = save();
  confirming(false);
  render();
  // 비운 보드에는 비우기 버튼이 없다. 다음에 누를 예제 링크로 초점을 옮긴다
  $('board-start').focus();
  status.textContent = ok ? t('보드를 비웠습니다.') : t('브라우저가 기록 삭제를 막고 있습니다. 브라우저의 사이트 데이터 설정을 확인해 주세요.');
});
// 고른 범위 그대로 내보낸다
const picked = () => ($('board-range').value === 'all' ? items : shownItems());
$('board-md').addEventListener('click', () => {
  const list = picked();
  copyText(boardMarkdown(list), status, t('{0}줄의 Markdown 표를 복사했습니다.', { 0: list.length }));
});
$('board-csv').addEventListener('click', () => {
  const list = picked();
  download('a11y-lens-board.csv', boardCsv(list), 'text/csv;charset=utf-8');
  status.textContent = t('{0}줄을 담은 CSV 파일을 받았습니다.', { 0: list.length });
});
