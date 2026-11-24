'use strict';
// 수동 점검표 화면. 항목과 집계 규칙은 /lib/checklist.js 에 있다
import { $, el, copyText } from '/lib/dom.js';
import { read, write, KEYS } from '/lib/store.js';
import { ITEMS, STATES, restore, initial, summarize, toText } from '/lib/checklist.js';

const status = $('status');
let data = restore(read(KEYS.checklist, null));
const incoming = new URLSearchParams(location.hash.slice(1)).get('target')?.trim().slice(0, 200);
let nextTarget = null;

const save = () => {
  if (!write(KEYS.checklist, data)) status.textContent = '이 브라우저가 저장을 막고 있어 기록은 이 창에서만 유지됩니다.';
};

const STATE_CLASS = { 미확인: 'empty', 통과: 'pass', '문제 있음': 'fail', '해당 없음': 'allowed' };

const showSummary = () => {
  const s = summarize(data);
  const box = $('summary');
  box.replaceChildren(
    el('span', 'chip pass', `통과 ${s.pass}`),
    el('span', 'chip fail', `문제 있음 ${s.problem}`),
    el('span', 'chip allowed', `해당 없음 ${s.skipped}`),
    el('span', 'chip', `미확인 ${s.pending}`),
    el('span', 'chip', s.rate === null ? '판정 전' : `판정한 항목 중 통과 ${s.rate}%`),
  );
};

const render = () => {
  $('target').value = data.target;
  const list = $('items');
  list.replaceChildren();
  for (const item of ITEMS) {
    const entry = data.entries[item.id];
    const li = el('li', STATE_CLASS[entry.state]);
    li.append(el('h3', '', item.title));
    li.append(el('p', 'detail', item.how));

    // 상태는 라디오 묶음으로 둔다. 선택 상자보다 한 번에 보이고 방향키로 바꿀 수 있다
    const group = el('fieldset', 'states');
    group.append(el('legend', 'visually-hidden', `${item.title} 판정`));
    for (const state of STATES) {
      const id = `${item.id}-${STATES.indexOf(state)}`;
      const input = el('input');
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
      });
      const label = el('label', '', state);
      label.htmlFor = id;
      label.prepend(input);
      group.append(label);
    }
    li.append(group);

    const noteId = `${item.id}-note`;
    const noteLabel = el('label', 'hint', '메모 (어느 화면의 어떤 요소인지)');
    noteLabel.htmlFor = noteId;
    const note = el('textarea');
    note.id = noteId;
    note.rows = 1;
    note.maxLength = 500;
    note.value = entry.note;
    note.addEventListener('change', () => {
      data.entries[item.id].note = note.value;
      save();
    });
    li.append(noteLabel, note);
    list.append(li);
  }
  showSummary();
};

$('target').addEventListener('change', () => {
  data.target = $('target').value;
  save();
});
$('copy').addEventListener('click', () => copyText(toText(data), status, '점검 결과를 복사했습니다.'));

const confirming = (on) => {
  $('reset').hidden = on;
  $('reset-confirm').hidden = !on;
  $('reset-cancel').hidden = !on;
  (on ? $('reset-confirm') : $('reset')).focus();
};
$('reset').addEventListener('click', () => {
  nextTarget = null;
  status.textContent = '판정과 메모를 모두 지웁니다. 되돌릴 수 없습니다.';
  confirming(true);
});
$('reset-cancel').addEventListener('click', () => {
  status.textContent = '지우지 않았습니다.';
  confirming(false);
});
$('reset-confirm').addEventListener('click', () => {
  data = initial();
  if (nextTarget) data.target = nextTarget;
  save();
  render();
  confirming(false);
  status.textContent = nextTarget ? `${nextTarget} 점검을 시작합니다. 이전 판정과 메모는 비웠습니다.` : '점검표를 처음 상태로 돌렸습니다.';
  if (nextTarget) { $('incoming-note').hidden = true; $('apply-incoming').hidden = true; }
  nextTarget = null;
});

if (incoming && incoming !== data.target) {
  const fresh = !data.target && Object.values(data.entries).every((entry) => entry.state === '미확인' && !entry.note);
  if (fresh) { data.target = incoming; save(); }
  else {
    $('incoming-note').hidden = false;
    $('incoming-note').textContent = `이번 자동 검사 대상은 “${incoming}”입니다. 현재 점검표는 이전 기록을 유지하고 있습니다.`;
    $('apply-incoming').hidden = false;
  }
}
$('apply-incoming').addEventListener('click', () => {
  nextTarget = incoming;
  status.textContent = '현재 점검표의 판정과 메모를 비우고 이번 검사 대상으로 시작합니다. 되돌릴 수 없습니다.';
  confirming(true);
});
render();

