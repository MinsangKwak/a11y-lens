'use strict';
// 수동 점검표 화면. 항목과 집계 규칙은 /lib/checklist.js 에 있다
import { $, el, copyText, download, tag } from '/lib/dom.js';
import { read, write, KEYS } from '/lib/store.js';
import { ITEMS, STATES, STATE_WORDS, restore, initial, summarize, toText, toMarkdown } from '/lib/checklist.js';
import { t } from '/lib/i18n.js';

const status = $('status');
const saved = read(KEYS.checklist, null);
let data = restore(saved);
const filter = $('state-filter');
if (['미확인', '문제 있음'].includes(saved?.filter)) filter.value = saved.filter;
const incoming = new URLSearchParams(location.hash.slice(1)).get('target')?.trim().slice(0, 200);
let nextTarget = null;

const save = () => {
  if (!write(KEYS.checklist, { ...data, filter: filter.value })) status.textContent = t('이 브라우저가 저장을 막고 있어 기록은 이 창에서만 유지됩니다.');
};

const STATE_CLASS = { 미확인: 'empty', 통과: 'pass', '문제 있음': 'fail', '해당 없음': 'allowed' };

const showSummary = () => {
  const s = summarize(data);
  const completed = s.total - s.pending;
  $('review-progress').max = s.total;
  $('review-progress').value = completed;
  // 끝나기 전에는 남은 수를 먼저 읽게 한다. 비율만 적으면 분모가 다른 통과 건수와 섞여 다 끝난 것처럼 읽힌다
  $('progress-value').textContent = t('{completed} / {total}개 확인 · 남은 항목 {pending}개', { completed, total: s.total, pending: s.pending });
  $('next-pending').hidden = s.pending === 0;
  const box = $('summary');
  box.replaceChildren(
    tag('pass', t('통과 {pass}', { pass: s.pass })),
    tag('fail', t('문제 있음 {problem}', { problem: s.problem })),
    tag('allowed', t('해당 없음 {skipped}', { skipped: s.skipped })),
    tag('', t('미확인 {pending}', { pending: s.pending })),
    tag('', s.rate === null ? t('판정 전') : t('판정 {judged}건 중 통과 {pass}건', { judged: s.pass + s.problem, pass: s.pass })),
  );
};

const applyFilter = (editing = null) => {
  let matches = 0;
  let deferred = false;
  for (const row of $('items').children) {
    const matched = filter.value === '전체' || data.entries[row.dataset.item].state === filter.value;
    if (matched) matches++;
    else if (row === editing) deferred = true;
    row.hidden = !matched && row !== editing;
  }
  const value = STATE_WORDS[filter.value] ?? t('전체');
  const text = matches ? t('{value} 항목 {matches}개', { value, matches }) : t('{value} 항목이 없습니다.', { value });
  $('filter-status').textContent = deferred ? t('{text} · 지금 바꾼 항목은 메모를 마치고 이동하면 숨겨집니다.', { text }) : text;
};

filter.addEventListener('change', () => {
  save();
  applyFilter();
});

const render = () => {
  $('target').value = data.target;
  const list = $('items');
  list.replaceChildren();
  for (const item of ITEMS) {
    const entry = data.entries[item.id];
    const li = el('li', STATE_CLASS[entry.state]);
    li.dataset.item = item.id;
    const heading = el('h3', '', item.title);
    heading.id = `${item.id}-heading`;
    li.append(heading);
    const procedure = el('details', 'review-procedure');
    const toggle = el('summary', '', t('점검 방법'));
    toggle.setAttribute('aria-label', t('{title} 점검 방법', { title: item.title }));
    const steps = el('ol');
    for (const step of item.steps) steps.append(el('li', '', step));
    procedure.append(toggle, steps);
    const expected = el('p', 'detail');
    expected.append(el('strong', '', t('기대 결과 ')), item.expected);
    li.append(procedure, expected);
    li.addEventListener('focusout', (event) => {
      if (!li.contains(event.relatedTarget) && filter.value !== '전체' && data.entries[item.id].state !== filter.value) applyFilter();
    });

    // 상태는 라디오 묶음으로 둔다. 선택 상자보다 한 번에 보이고 방향키로 바꿀 수 있다
    const group = el('fieldset', 'states');
    group.append(el('legend', 'visually-hidden', t('{title} 판정', { title: item.title })));
    for (const state of STATES) {
      const id = `${item.id}-${STATES.indexOf(state)}`;
      const input = el('input', 'kms-check__input');
      input.type = 'radio';
      input.name = item.id;
      input.id = id;
      input.value = state;
      input.checked = entry.state === state;
      input.addEventListener('change', () => {
        data.entries[item.id].state = state;
        li.className = STATE_CLASS[state];
        save();
        showSummary();
        applyFilter(li.contains(document.activeElement) ? li : null);
      });
      const label = el('label', '', STATE_WORDS[state]);
      label.htmlFor = id;
      label.prepend(input);
      group.append(label);
    }
    li.append(group);

    const noteId = `${item.id}-note`;
    const noteLabel = el('label', 'hint', t('메모 (어느 화면의 어떤 요소인지)'));
    noteLabel.htmlFor = noteId;
    noteLabel.id = `${noteId}-label`;
    const note = el('textarea', 'kms-input kms-input--area');
    note.id = noteId;
    note.setAttribute('aria-labelledby', `${heading.id} ${noteLabel.id}`);
    note.rows = 1;
    note.maxLength = 500;
    note.value = entry.note;
    note.addEventListener('input', () => {
      data.entries[item.id].note = note.value;
      save();
    });
    li.append(noteLabel, note);
    list.append(li);
  }
  showSummary();
  applyFilter();
};

// 지금 초점이 있는 항목의 다음부터 찾고, 끝까지 없으면 처음부터 다시 찾는다. 걸러져 숨은 항목은 보이게 한 뒤 간다
$('next-pending').addEventListener('click', () => {
  const rows = [...$('items').children];
  const from = rows.findIndex((row) => row.contains(document.activeElement));
  const next = [...rows.slice(from + 1), ...rows.slice(0, from + 1)].find((row) => data.entries[row.dataset.item].state === '미확인');
  if (!next) return;
  next.hidden = false;
  next.querySelector('input[type="radio"]:checked').focus();
  next.scrollIntoView({ block: 'start' });
});

$('target').addEventListener('input', () => {
  data.target = $('target').value;
  save();
});
$('copy').addEventListener('click', () => copyText(toText(data), status, t('점검 결과를 복사했습니다.')));

$('download-review').addEventListener('click', () => {
  download('a11y-lens-manual-review.md', toMarkdown(data), 'text/markdown;charset=utf-8');
  status.textContent = t('전체 점검 결과와 메모를 Markdown 파일로 준비했습니다.');
});

const confirming = (on) => {
  $('reset').hidden = on;
  $('reset-confirm').hidden = !on;
  $('reset-cancel').hidden = !on;
  // 지우는 확인은 취소에 먼저 초점을 둔다
  (on ? $('reset-cancel') : (nextTarget ? $('apply-incoming') : $('reset'))).focus();
};
$('reset').addEventListener('click', () => {
  nextTarget = null;
  status.textContent = t('판정과 메모를 모두 지웁니다. 되돌릴 수 없습니다.');
  confirming(true);
});
$('reset-cancel').addEventListener('click', () => {
  status.textContent = t('지우지 않았습니다.');
  confirming(false);
});
$('reset-confirm').addEventListener('click', () => {
  data = initial();
  filter.value = '전체';
  if (nextTarget) data.target = nextTarget;
  save();
  render();
  confirming(false);
  status.textContent = nextTarget ? t('{nextTarget} 점검을 시작합니다. 이전 판정과 메모는 비웠습니다.', { nextTarget }) : t('점검표를 처음 상태로 돌렸습니다.');
  if (nextTarget) {
    $('incoming-note').hidden = true;
    $('apply-incoming').hidden = true;
    $('target').focus();
  }
  nextTarget = null;
});

if (incoming && incoming !== data.target) {
  const fresh = !data.target && Object.values(data.entries).every((entry) => entry.state === '미확인' && !entry.note);
  if (fresh) { data.target = incoming; save(); }
  else {
    $('incoming-note').hidden = false;
    $('incoming-note').textContent = t('이번 자동 검사 대상은 “{incoming}”입니다. 현재 점검표는 이전 기록을 유지하고 있습니다.', { incoming });
    $('apply-incoming').hidden = false;
  }
}
$('apply-incoming').addEventListener('click', () => {
  nextTarget = incoming;
  status.textContent = t('현재 점검표의 판정과 메모를 비우고 이번 검사 대상으로 시작합니다. 되돌릴 수 없습니다.');
  confirming(true);
});
render();
// 넓은 화면에서는 대상과 판정별 수를 펼쳐 두고, 좁은 화면에서는 접어 진행률과 첫 질문이 먼저 보이게 한다
$('check-more').open = matchMedia('(min-width: 52rem)').matches;
