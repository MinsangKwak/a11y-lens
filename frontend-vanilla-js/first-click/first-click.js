'use strict';
// 첫클릭 테스트 화면. 집계 규칙은 /lib/first-click.js 에 있고 여기서는 그리기와 입력만 다룬다
import { $, el } from '/lib/dom.js';
import { read, write, KEYS } from '/lib/store.js';
import { restore, boxFrom, validBox, summarize, withQuestion, withBox, withPoint, clamp } from '/lib/first-click.js';
import { t } from '/lib/i18n.js';

const screen = $('screen');
const status = $('status');

let data = restore(read(KEYS.firstClick, null));
// setup: 설정 · try: 참여 · result: 결과
let stage = 'setup';
let aiming = false;
let corner = null;
let cursor = [0.5, 0.5];

const save = () => {
  if (!write(KEYS.firstClick, data)) status.textContent = t('이 브라우저가 저장을 막고 있어 기록은 이 창에서만 유지됩니다.');
};

const pct = (n) => `${(n * 100).toFixed(2)}%`;

const place = (node, [x, y]) => {
  node.style.left = pct(x);
  node.style.top = pct(y);
};

const draw = () => {
  const [l, t, r, b] = data.box;
  const target = $('target');
  target.style.left = pct(l);
  target.style.top = pct(t);
  target.style.width = pct(r - l);
  target.style.height = pct(b - t);
  // 참여 화면에서는 목표를 숨긴다 — 보이면 답을 알려 주는 셈이다
  target.hidden = stage === 'try';

  const cross = $('cursor');
  cross.hidden = !(stage === 'try' || aiming);
  place(cross, cursor);

  const points = $('points');
  points.replaceChildren();
  if (stage === 'result') {
    for (const p of data.points) {
      const dot = el('i', 'point');
      place(dot, p);
      points.append(dot);
    }
  }

  const s = summarize(data);
  $('m-total').textContent = String(s.total);
  $('m-hits').textContent = String(s.hits);
  $('m-rate').textContent = s.rate === null ? '—' : `${s.rate}%`;

  ['b0', 'b1', 'b2', 'b3'].forEach((id, i) => { $(id).value = String(Math.round(data.box[i] * 100)); });
};

const LABEL = { setup: t('테스트 설정'), try: t('참여 화면'), result: t('응답 결과') };

const go = (next, focus = true) => {
  stage = next;
  aiming = false;
  corner = null;
  cursor = [0.5, 0.5];
  $('stage-label').textContent = LABEL[stage];
  $('stage-title').textContent = stage === 'try' ? data.question : stage === 'result' ? t('첫클릭 결과') : t('목표 영역과 질문');
  $('setup').hidden = stage !== 'setup';
  $('numbers').hidden = stage !== 'setup';
  $('prompt').hidden = stage !== 'try';
  $('metrics').hidden = stage !== 'result';
  $('start').hidden = stage !== 'setup';
  $('again').hidden = stage !== 'result';
  $('back').hidden = stage === 'setup';
  $('show-result').hidden = stage !== 'setup' || data.points.length === 0;
  $('aim').setAttribute('aria-pressed', 'false');
  $('aim').textContent = t('목표 영역 다시 그리기');
  screen.disabled = stage !== 'try';
  screen.setAttribute('aria-label', stage === 'try' ? t('{question} 화면에서 한 곳을 선택하세요', { question: data.question }) : t('테스트 화면'));
  status.textContent = '';
  draw();
  // 단계가 바뀌면 화면 읽기 프로그램이 새 제목부터 읽도록 초점을 옮긴다
  if (focus) $('stage-title').focus();
};

const choose = (point) => {
  if (stage === 'try') {
    data = withPoint(data, point);
    save();
    go('result');
    return;
  }
  if (!aiming) return;
  if (!corner) {
    corner = point;
    status.textContent = t('반대쪽 모서리를 선택하세요.');
    return;
  }
  const box = boxFrom(corner, point);
  corner = null;
  if (!box) {
    status.textContent = t('영역이 너무 작습니다. 첫 번째 모서리부터 다시 선택하세요.');
    return;
  }
  data = withBox(data, box);
  save();
  aiming = false;
  screen.disabled = true;
  $('aim').setAttribute('aria-pressed', 'false');
  $('aim').textContent = t('목표 영역 다시 그리기');
  status.textContent = t('목표 영역을 바꿨습니다. 이전 선택 집계는 비웠습니다.');
  $('show-result').hidden = true;
  draw();
};

screen.addEventListener('click', (event) => {
  // Enter · 스페이스로 누른 클릭은 detail 이 0 이다. 이때는 십자 표시 자리를 쓴다
  if (event.detail === 0) return choose(cursor);
  const r = screen.getBoundingClientRect();
  choose([clamp((event.clientX - r.left) / r.width), clamp((event.clientY - r.top) / r.height)]);
});

screen.addEventListener('keydown', (event) => {
  const step = event.shiftKey ? 0.1 : 0.02;
  const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
  if (!move) return;
  event.preventDefault();
  cursor = [clamp(cursor[0] + move[0]), clamp(cursor[1] + move[1])];
  draw();
});

$('question').value = data.question;
$('question').addEventListener('change', () => {
  const question = $('question').value.trim();
  if (!question) {
    status.textContent = t('질문을 입력하세요.');
    $('question').value = data.question;
    return;
  }
  const before = data.points.length;
  data = withQuestion(data, question);
  save();
  status.textContent = before && !data.points.length ? t('질문을 바꿔 이전 선택 집계를 비웠습니다.') : '';
  $('show-result').hidden = data.points.length === 0;
});

$('aim').addEventListener('click', () => {
  aiming = !aiming;
  corner = null;
  screen.disabled = !aiming;
  $('aim').setAttribute('aria-pressed', String(aiming));
  $('aim').textContent = aiming ? t('영역 그리기 취소') : t('목표 영역 다시 그리기');
  status.textContent = aiming ? t('화면에서 목표 영역의 첫 번째 모서리를 선택하세요.') : '';
  draw();
  if (aiming) screen.focus();
});

['b0', 'b1', 'b2', 'b3'].forEach((id, i) => {
  $(id).addEventListener('change', () => {
    const box = [...data.box];
    box[i] = clamp(Number($(id).value) / 100);
    if (!validBox(box)) {
      status.textContent = t('왼쪽은 오른쪽보다, 위쪽은 아래쪽보다 1.5% 이상 작아야 합니다.');
      draw();
      return;
    }
    data = withBox(data, box);
    save();
    status.textContent = t('목표 영역을 바꿨습니다. 이전 선택 집계는 비웠습니다.');
    $('show-result').hidden = true;
    draw();
  });
});

$('start').addEventListener('click', () => {
  if (!data.question.trim()) {
    status.textContent = t('질문을 입력하세요.');
    return;
  }
  go('try');
});
$('again').addEventListener('click', () => go('try'));
$('back').addEventListener('click', () => go('setup'));
$('show-result').addEventListener('click', () => go('result'));

// 처음 열 때는 제목으로 초점을 빼앗지 않는다 — 건너뛰기 링크부터 읽히게 한다
go('setup', false);
