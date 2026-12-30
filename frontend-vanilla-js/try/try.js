'use strict';
// 검사 흐름(범위 → 대상 → 결과). 판정·추천색·대조는 project/engine-typescript/core 의 빌드 산출물을 그대로 가져다 쓴다 — 잣대를 한 벌로 유지한다(작업 지침)
import {
  AUDIT, RUN_AXE, AXE_RULES, AXE_SKIPPED, toIssues, diff, diffIssues, recheck,
  suggestColor, suggestBacking, AA, VISIBLE_ONLY, fixExample,
} from '/engine/index.js';
import { $, el, swatch, copyText, download, droppable, termRows, tag } from '/lib/dom.js';
import { LIMITS, sizeText } from '/lib/limits.js';
import { decodeText, listZip, readEntry, ZipError } from '/lib/zip.js';
import { pagesOf, baseOf, findSheet } from '/lib/zip-site.js';
import { fetchNotes } from '/lib/remote.js';
import { SESSION_KEYS, KEYS, read, write, takeSession, writeSession } from '/lib/store.js';
import { sourceOf, contrastRow, issueRow, planTransfer, mergeBoard, observeBoard, BOARD_MAX } from '/lib/board.js';
import { againstBaseline } from '/lib/baseline.js';
import { badgeSvg } from '/lib/badge.js';
import { countsOf, kwcagRows } from './report-export.js';
import { currentWork, rememberWork } from '/lib/work.js';
import { createDocumentReview } from './document-review.js';
import { t, locale } from '/lib/i18n.js';

// 예제 화면. 결과 수치는 엔진이 매번 다시 잰다 — 여기 적힌 기대값은 없다
// 수정 후 예제는 일부러 덜 고친 자리(.note)와 구조를 바꾼 자리(.card 의 작은 글씨)를 남겨 대조의 네 갈래를 모두 보여 준다
const SAMPLES = {
  before: `<!doctype html>
<html lang="ko">
<head>
<title>가을 금리 우대 이벤트</title>
<style>
  body { margin: 0; font: 16px/1.6 system-ui, sans-serif; color: #222; background: #fff; }
  .hero { padding: 40px 24px; color: #fff; background: linear-gradient(135deg, #3b82f6, #a855f7); }
  .hero h1 { margin: 0 0 8px; font-size: 32px; }
  main { padding: 24px; }
  h2 { font-size: 24px; color: #949494; margin: 0 0 8px; }
  .note { color: #999; }
  .faded { opacity: .4; }
  .brand { color: #ff6b00; font-weight: 700; }
  .card { background: #f3f4f6; padding: 16px; border-radius: 8px; }
  .card small { color: #a3a3a3; font-size: 13px; }
  button { padding: 8px 16px; }
</style>
</head>
<body>
  <section class="hero">
    <h1>가을 금리 우대 이벤트</h1>
    <p>11월 30일까지 신청하세요</p>
  </section>
  <main>
    <h2>상품 안내</h2>
    <p class="note">우대 금리는 조건 충족 시 적용됩니다.</p>
    <p class="faded">자세한 내용은 약관을 확인하세요.</p>
    <p class="brand">브랜드 강조 문구</p>
    <div class="card">
      <p>예금 금리 연 3.2%</p>
      <small>세전 기준 · 변동될 수 있음</small>
    </div>
    <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='40'%3E%3Crect width='120' height='40' fill='%23f59e0b'/%3E%3C/svg%3E" width="120" height="40">
    <p>이름 <input class="kms-input" type="text"></p>
    <button class="kms-btn"></button>
    <table>
      <caption>신청 방법</caption>
      <tr><td>신청 채널</td><td>준비물</td></tr>
      <tr><td>모바일</td><td>본인 명의 휴대전화</td></tr>
    </table>
  </main>
</body>
</html>`,
  after: `<!doctype html>
<html lang="ko">
<head>
<title>가을 금리 우대 이벤트</title>
<style>
  body { margin: 0; font: 16px/1.6 system-ui, sans-serif; color: #222; background: #fff; }
  .hero { padding: 40px 24px; color: #fff; background: #1d4ed8; }
  .hero h1 { margin: 0 0 8px; font-size: 32px; }
  main { padding: 24px; }
  h2 { font-size: 24px; color: #6b6b6b; margin: 0 0 8px; }
  .note { color: #8a8a8a; }
  .faded { color: #595959; }
  .brand { color: #ff6b00; font-weight: 700; }
  .card { background: #f3f4f6; padding: 16px; border-radius: 8px; }
  .card .fine { color: #595959; font-size: 13px; margin: 0; }
  button { padding: 8px 16px; }
</style>
</head>
<body>
  <section class="hero">
    <h1>가을 금리 우대 이벤트</h1>
    <p>11월 30일까지 신청하세요</p>
  </section>
  <main>
    <h2>상품 안내</h2>
    <p class="note">우대 금리는 조건 충족 시 적용됩니다.</p>
    <p class="faded">자세한 내용은 약관을 확인하세요.</p>
    <p class="brand">브랜드 강조 문구</p>
    <div class="card">
      <p>예금 금리 연 3.2%</p>
      <p class="fine">세전 기준 · 변동될 수 있음</p>
    </div>
    <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='40'%3E%3Crect width='120' height='40' fill='%23f59e0b'/%3E%3C/svg%3E" width="120" height="40" alt="가을 이벤트 배너">
    <p><label>이름 <input class="kms-input" type="text"></label></p>
    <button class="kms-btn">신청하기</button>
    <table>
      <caption>신청 방법</caption>
      <tr><th scope="col">신청 채널</th><th scope="col">준비물</th></tr>
      <tr><td>모바일</td><td>본인 명의 휴대전화</td></tr>
    </table>
  </main>
</body>
</html>`,
};
let frame = $('target');
const documentReview = createDocumentReview(() => frame);
let viewport = null;
let reviewDocumentId = null;
const resetReviews = () => {
  reviewDocumentId = null;
  documentReview.reset();
  viewport?.reset();
  $('viewport-review').hidden = true;
};
const enableReviews = async (id) => {
  reviewDocumentId = id;
  documentReview.enable(id);
  try {
    const { createViewportReview } = await import('./viewport-review.js');
    if (reviewDocumentId !== id) return;
    viewport ??= createViewportReview($('viewport-review'), () => frame);
    viewport.enable();
  } catch {
    if (reviewDocumentId !== id) return;
    $('viewport-review').textContent = t('화면 폭과 텍스트 간격 도구를 불러오지 못했습니다. 원래 화면에서 확인하세요.');
    $('viewport-review').hidden = false;
  }
};
const runButton = $('run');
const status = $('status');

let runner = null;
let pending = null;
let inspecting = null;
let counter = 0;
// "검사하기" 를 누른 횟수. 같은 번에 같은 화면을 다시 열어도 자기 자신과 대조하지 않게 한다
let generation = 0;
// 대상별 직전 검사. 열쇠는 대상의 종류와 경로다 — 수정본 ZIP 을 다시 올리면 같은 경로의 화면끼리 대조한다
// 로그인을 붙이면 이 자리를 계정의 이력으로 바꾼다
const history = new Map();
// 지금 화면에 보이는 검사와 대조 결과. 보고서와 수정 요청서를 만들 때 쓴다
let latest = null;
let openSampleReview = false;
let changes = null;
// 1단계에서 고른 범위. 고르지 않은 검사는 결과 · 보고서 · 대조에서 뺀다
let scope = { contrast: true, axe: true };
let busy = false;
// 고른 검사가 모두 실패한 보고서와 그때의 문서. 건수 · 점수 · 전달 대신 다시 검사할 길을 낸다
let failure = null;
let retryDoc = null;
let resultFilter = 'all';
const runId = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const recordIds = new Map();

const setBusy = (on, label = t('검사를 진행하고 있습니다.')) => {
  busy = on;
  if (on) {
    resetReviews();
    latest = null;
    $('source-notes').replaceChildren();
    $('work-save-note').textContent = '';
    failure = null;
    $('result-headline').hidden = true;
    $('result-score-note').hidden = true;
    $('result-partial').hidden = true;
    $('export-menu').open = false;
    frame.hidden = false;
    $('preview-empty').hidden = true;
  }
  $('scan-working').hidden = !on;
  $('scan-label').textContent = label;
  // 검사 중에는 결과용 버튼과 미리보기 설정을 접어 검사 프레임을 화면 가까이 올린다. 화면 밖의 프레임은 브라우저가 늦게 돌린다
  $('step-result').classList.toggle('scanning', on);
  $('result-failed').hidden = on || !failure;
  $('result-actions').hidden = on || !latest;
  // 검사 프레임을 숨기면 배치 실측값이 달라지므로 결과 목록만 감춘다.
  $('result-board').hidden = !on && !latest;
  $('result-results').hidden = $('result-numbers').hidden = on || !latest;
  $('result-board').setAttribute('aria-busy', String(on));
  runButton.disabled = on;
  for (const id of ['again', 'again-end', 'restart']) $(id).disabled = on;
  $('again-end').hidden = $('to-next').hidden = on || !latest;
  $('to-next').disabled = on || !latest;
  for (const button of $('pages').querySelectorAll('button')) button.disabled = on;
  $('download').disabled = on || !latest;
  $('download-html').disabled = on || !latest;
  $('copy-request').disabled = on || !latest;
  for (const id of ['open-report', 'download-badge', 'share-open']) {
    const button = document.getElementById(id);
    if (button) button.disabled = on || !latest;
  }
};

let resultRows = [];
// 결과 줄마다 보드로 보낼 줄을 붙여 둔다. 보낼 수 없는 줄(직접 확인 · 예외)은 null
const sendable = new WeakMap();
let boardSource = '';

const filterButtons = $('result-filters').querySelectorAll('button');
const chooseFilter = (name) => {
  resultFilter = name;
  for (const choice of filterButtons) choice.setAttribute('aria-pressed', String(choice.dataset.filter === name));
};

// 고칠 것이 있으면 그 묶음을 먼저 연다. 분류마다 건수를 적어 다른 묶음에 무엇이 남았는지 보이게 한다
const indexResultRows = (reportScope) => {
  const lists = [];
  if (reportScope.axe) lists.push($('issues'));
  if (reportScope.contrast) lists.push($('contrast'));
  if (reportScope.axe) lists.push($('review'));
  resultRows = [];
  for (const list of lists) {
    for (const element of list.children) {
      resultRows.push({ element, list, verdict: element.className, searchText: null });
    }
  }
  const found = resultRows.filter((row) => row.verdict !== 'empty');
  for (const mark of $('result-filters').querySelectorAll('[data-count]')) {
    const name = mark.dataset.count;
    mark.textContent = String(name === 'all' ? found.length : found.filter((row) => row.verdict === name).length);
  }
  chooseFilter(found.some((row) => row.verdict === 'fail') ? 'fail' : 'all');
};

// 보드로 보낼 줄을 센다. 화면의 건수, 실행 버튼의 글, 실제로 더하는 줄이 모두 이 함수의 답을 쓴다
const boardPlan = () => {
  const rows = resultRows.filter((row) => row.verdict !== 'empty');
  const pick = (list) => list.map((row) => sendable.get(row.element) ?? null);
  return planTransfer({
    visible: pick(rows.filter((row) => !row.element.hidden)),
    all: pick(rows),
    scope: document.querySelector('input[name="board-scope"]:checked').value,
    current: read(KEYS.board, []),
  });
};

// 수정본을 다시 검사했으면 보드에 있던 같은 화면의 줄에 재검사 결과를 적는다. 담당자와 작업 상태는 그대로 둔다
const noteRecheck = (report) => {
  if (!changes || changes.after !== report) return 0;
  const seen = observeBoard(read(KEYS.board, []), report, changes.rows);
  return seen.changed && write(KEYS.board, seen.items) ? seen.changed : 0;
};

const showBoardPlan = () => {
  const rows = resultRows.filter((row) => row.verdict !== 'empty');
  const shown = rows.filter((row) => !row.element.hidden).length;
  const plan = boardPlan();
  const scope = document.querySelector('input[name="board-scope"]:checked').value;
  // 추린 목록과 전체가 다를 때만 범위를 고르게 한다
  $('board-scope-box').hidden = shown === rows.length;
  $('board-scope-visible').textContent = t('현재 검색 결과 {0}건', { 0: shown });
  $('board-scope-all').textContent = t('전체 결과 {0}건', { 0: rows.length });
  const sendableCount = plan.picked - plan.excluded;
  const parts = [];
  if (!plan.picked) parts.push(t('추가할 항목이 없습니다.'));
  else if (!sendableCount) parts.push(t('고른 {0}건은 사람이 먼저 확인할 항목이라 보드로 보내지 않습니다.', { 0: plan.picked }));
  else {
    parts.push(scope === 'all' ? t('전체 결과에서 추가할 수 있는 항목 {0}건', { 0: sendableCount }) : t('추가할 수 있는 항목 {0}건', { 0: sendableCount }));
    if (plan.excluded) parts.push(t('직접 확인과 예외 항목 {0}건은 제외합니다.', { 0: plan.excluded }));
    if (plan.duplicate) parts.push(t('이미 추가한 항목 {0}건', { 0: plan.duplicate }));
    if (plan.overflow) parts.push(t('보드는 {max}건까지 남습니다. 새 항목 {fresh}건 중 {fit}건만 담을 수 있고 {over}건은 담지 못합니다. 먼저 보드를 내보내 정리할 수 있습니다.', { max: BOARD_MAX, fresh: plan.fresh, fit: plan.additions.length, over: plan.overflow }));
  }
  $('board-plan').textContent = parts.join(' · ');
  const button = $('to-board');
  button.disabled = !latest || !plan.additions.length;
  button.textContent = plan.overflow && plan.additions.length
    ? t('앞의 {0}건만 보드에 추가', { 0: plan.additions.length })
    : t('보드에 {0}건 추가', { 0: plan.additions.length });
  $('board-manual').hidden = !(plan.picked && !sendableCount);
};

const filterResults = () => {
  const query = $('result-query').value.trim().toLocaleLowerCase('ko-KR');
  let shown = 0;
  let total = 0;
  for (const row of resultRows) {
    const empty = row.verdict === 'empty';
    let visible = resultFilter === 'all' || row.verdict === resultFilter;
    if (visible && query && !empty) {
      row.searchText ??= row.element.textContent.toLocaleLowerCase('ko-KR');
      visible = row.searchText.includes(query);
    }
    if (empty) visible = !query && resultFilter === 'all';
    else {
      total++;
      if (visible) shown++;
    }
    const hidden = !visible;
    if (row.element.hidden !== hidden) row.element.hidden = hidden;
  }
  // 보이는 줄이 없는 묶음은 제목만 남지 않게 함께 접는다
  for (const id of ['sec-axe', 'sec-contrast', 'sec-review']) {
    const rows = resultRows.filter((row) => row.list.parentElement.id === id);
    $(id).hidden = !rows.some((row) => !row.element.hidden);
  }
  // 찾기나 분류를 바꾸면 보드로 추가할 범위도 지금 보이는 목록으로 되돌린다. 숨긴 전체 목록이 저절로 골라지지 않게 한다
  document.querySelector('input[name="board-scope"][value="visible"]').checked = true;
  $('board-sent').textContent = '';
  showBoardPlan();
  const output = $('result-count');
  const summary = t('전체 {total}건 중 {shown}건 표시{0}', { total, shown, 0: shown === 0 && total > 0 ? t(' · 검색어나 분류를 바꿔보세요.') : '' });
  if (output.textContent !== summary) output.textContent = summary;
};
$('result-query').addEventListener('input', filterResults);
for (const button of filterButtons) button.addEventListener('click', () => {
  if (resultFilter === button.dataset.filter) return;
  chooseFilter(button.dataset.filter);
  filterResults();
});

const VERDICT = { fail: t('기준 미달'), undeterminable: t('판단 불가'), allowed: t('합의된 예외') };

const empty = (list, text) => list.append(el('li', 'empty', text));

// 추천색·단색 받침을 CSS 한 덩이로 만든다. 선택자는 엔진이 낸 경로를 그대로 쓴다 — 외주사가 그 자리를 찾을 수 있다
const fixOf = (f) => {
  if (f.verdict === 'allowed') return null;
  if (f.ratio === null) {
    const back = suggestBacking(f.fg, f.required);
    if (!back) return { note: t('그림·그라데이션 위 글자입니다. 글자색과 바탕을 함께 조정한 뒤 다시 재세요.') };
    return {
      note: t('그림·그라데이션은 위치마다 밝기가 달라 글자색만으로는 통과를 보장할 수 없습니다. 글자 뒤에 단색 받침을 깔고 실제 화면에서 다시 재세요. 받침 {hex} 기준 {ratio} : 1 입니다.', { hex: back.hex, ratio: back.ratio }),
      css: `${f.selector} {\n  background-color: ${back.hex};\n}`,
    };
  }
  const s = suggestColor(f.fg, f.bg, f.required);
  if (!s) return { note: t('바탕을 유지한 채로는 기준을 넘는 글자색이 없습니다. 배경색도 함께 바꿔야 합니다.') };
  return {
    note: t('바탕 {bg} 를 그대로 두고 가장 가까운 글자색입니다. 예상 {ratio} : 1 (기준 {required}).', { bg: f.bg, ratio: s.ratio, required: f.required }),
    hex: s.hex,
    css: `${f.selector} {\n  color: ${s.hex};\n}`,
  };
};

// 항목마다 이름과 수치만 먼저 보이고 근거와 수정안은 펼쳐 본다. 넓은 화면에서는 펼쳐 둔다
const wideScreen = matchMedia('(min-width: 48rem)');
const moreOf = (item) => {
  const more = el('details', 'finding-more');
  more.open = wideScreen.matches;
  more.append(el('summary', 'evidence-summary', t('위치와 수정안')));
  item.append(more);
  return more;
};

const renderFix = (item, fix) => {
  if (!fix) return;
  const box = el('div', 'fix');
  const note = el('p', 'detail');
  if (fix.hex) note.append(swatch(fix.hex), t('추천색 {hex} · ', { hex: fix.hex }));
  note.append(fix.note);
  box.append(note);
  if (fix.css) {
    box.append(el('pre', 'snippet', fix.css));
    const button = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('CSS 복사'));
    button.type = 'button';
    button.addEventListener('click', () => copyText(fix.css, status, t('CSS 를 복사했습니다.')));
    box.append(button);
  }
  item.append(box);
};

const renderContrast = (result) => {
  const list = $('contrast');
  list.replaceChildren();
  if (!result) return empty(list, t('명암비 검사를 실행하지 못했습니다.'));
  if (result.scanned === 0) return empty(list, t('측정할 글자가 없어 명암비를 판정할 수 없습니다.'));
  if (!result.findings.length) return empty(list, t('측정한 텍스트 요소 {scanned}개가 명암비 기준을 충족합니다.', { scanned: result.scanned }));
  for (const f of result.findings) {
    const item = el('li', f.verdict);
    sendable.set(item, contrastRow(boardSource, f));
    const head = el('div', 'head');
    head.append(el('span', '', VERDICT[f.verdict]));
    head.append(el('span', 'tag', f.ratio === null ? t('바탕을 단일 색으로 측정 불가') : t('{ratio} : 1 (기준 {required}{0})', { ratio: f.ratio, required: f.required, 0: f.large ? t(', 큰 글씨') : '' })));
    item.append(head);
    item.append(el('p', 'detail', `“${f.text}”`));
    const more = moreOf(item);
    const colors = el('p', 'detail');
    colors.append(swatch(f.fg), t('글자 {fg}', { fg: f.fg }));
    if (f.bg) colors.append('  ', swatch(f.bg), t('바탕 {bg}', { bg: f.bg }));
    colors.append(`  · ${Math.round(f.font.px * 10) / 10}px ${f.font.weight}`);
    more.append(colors);
    more.append(el('code', 'sel', f.selector));
    renderFix(more, fixOf(f));
    list.append(item);
  }
};

// 엔진은 수정 예시를 한국어로 준다. 설명과 예시 코드 안의 자리 표시 문구를 지금 언어로 옮긴다. 사전에 없는 글(검사한 문서의 글)은 그대로 둔다
const fixFor = (rule, html) => {
  const fix = fixExample(rule, html);
  return fix && { ...fix, note: t(fix.note), after: fix.after?.replace(/(?<=["'>])[^"'<>]*[가-힣][^"'<>]*(?=["'<])/g, (text) => t(text)) };
};

// 규칙 위반에 수정 전후 예시를 붙인다. 예시의 문구는 자리 표시이고 내용은 사람이 정한다
const renderExample = (item, issue) => {
  if (issue.verdict !== 'fail') return;
  const fix = fixFor(issue.rule, issue.html);
  if (!fix) return;
  const box = el('div', 'fix');
  box.append(el('p', 'detail', fix.note));
  if (fix.after) {
    const code = el('div', 'fix-code');
    for (const [label, text] of [[t('수정 전'), fix.before], [t('수정 후 예시'), fix.after]]) {
      if (!text) continue;
      const figure = el('figure');
      figure.append(el('figcaption', '', label), el('pre', 'snippet', text));
      code.append(figure);
    }
    box.append(code);
    const button = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('수정 예시 복사'));
    button.type = 'button';
    button.addEventListener('click', () => copyText(fix.after, status, t('수정 예시를 복사했습니다.')));
    box.append(button);
  }
  item.append(box);
};

const renderIssues = (list, items, none) => {
  list.replaceChildren();
  if (!items) return empty(list, t('접근성 규칙 검사를 실행하지 못했습니다.'));
  if (!items.length) return empty(list, none);
  for (const i of items) {
    const item = el('li', i.verdict);
    sendable.set(item, issueRow(boardSource, i));
    const head = el('div', 'head');
    head.append(el('span', '', t(i.what)));
    head.append(el('span', 'tag', `${i.rule} · ${i.impact}`));
    item.append(head);
    if (i.reason) item.append(el('p', 'detail', i.reason));
    const more = moreOf(item);
    more.append(el('code', 'sel', i.selector));
    renderExample(more, i);
    if (i.html) {
      const evidence = el('details', 'finding-evidence');
      evidence.append(el('summary', 'evidence-summary', t('원본 HTML 보기')));
      evidence.append(el('code', 'evidence-code', i.html));
      more.append(evidence);
    }
    list.append(item);
  }
};

const renderSummary = (contrast, axe, errors, info, initialOnly, score) => {
  const box = $('summary');
  box.replaceChildren();
  const chip = (cls, text) => box.append(tag(cls, text));
  // 점수는 자동 검사가 본 범위의 통과율이다. 일부만 검사한 결과에는 붙이지 않는다
  if (score && score.score !== null) chip(score.grade === 'poor' ? 'fail' : score.grade === 'fair' ? 'unknown' : '', t('자동 검사 점수 {score}점', { score: score.score }));
  // 스타일을 다 입히지 못한 화면의 "미달 0" 은 통과가 아니다. 수치보다 먼저 보이게 한다(작업 지침)
  if (info && info.stylesFound > info.stylesApplied) chip('unknown', t('스타일시트 {0}개 미반영 · 수치가 실제와 다를 수 있음', { 0: info.stylesFound - info.stylesApplied }));
  if (info?.mode === 'rendered') chip('', info.hashRoute ? t('렌더링된 화면 검사 · 해시 경로 반영') : t('렌더링된 화면 검사'));
  if (info?.mode === 'static') chip('', t('주소의 HTML 검사'));
  if (initialOnly) chip('unknown', t('초기 문서만 검사됨'));
  if (contrast && !contrast.scanned) chip('unknown', t('명암비 측정 대상 없음'));
  if (contrast?.scanned) {
    const count = (v) => contrast.findings.filter((f) => f.verdict === v).length;
    chip('', t('텍스트 요소 {scanned}개 검사', { scanned: contrast.scanned }));
    chip('fail', t('명암비 미달 {0}', { 0: count('fail') }));
    chip('unknown', t('판단 불가 {0}', { 0: count('undeterminable') }));
    if (count('allowed')) chip('', t('예외 {0}', { 0: count('allowed') }));
  }
  if (axe) {
    chip('fail', t('규칙 위반 {length}', { length: axe.issues.filter((i) => i.verdict === 'fail').length }));
    chip('', t('규칙 {tested}개 실행', { tested: axe.rules.tested }));
  }
  for (const e of errors) chip('fail', t('{0} 검사 실패: {message}', { 0: e.stage === 'axe' ? t('규칙') : t('명암비'), message: e.message }));
};

// 결과 맨 위의 한 줄. 고칠 것 · 직접 볼 것 · 합의된 예외를 나눠 적고, 점수가 무엇을 재고 무엇을 뺐는지 바로 아래에 붙인다
const STAGE = { contrast: t('명암비'), axe: t('접근성 규칙') };
const failedStages = (report) => ['contrast', 'axe'].filter((stage) => report.scope[stage] && !report.checks[stage]);

const renderHeadline = (report, before) => {
  const counts = countsOf(report);
  const allowed = report.findings.filter((f) => f.verdict === 'allowed').length;
  const broken = failedStages(report);
  let parts = [t('수정 필요 {0}건', { 0: counts.fail + counts.issues }), t('직접 확인 {0}건', { 0: counts.score.undeterminable })];
  if (allowed) parts.push(t('예외 {0}건', { 0: allowed }));
  // 한쪽 검사만 실패했으면 마친 검사의 건수와 실패한 검사를 갈라 적는다. 실패한 쪽을 0건으로 읽히게 두지 않는다
  if (broken.length) {
    parts = ['contrast', 'axe'].filter((stage) => report.scope[stage]).map((stage) => broken.includes(stage)
      ? t('{0} 측정 실패', { 0: STAGE[stage] })
      : t('{0} 수정 필요 {1}건', { 0: STAGE[stage], 1: stage === 'axe' ? counts.issues : counts.fail }));
  }
  // 수정본을 다시 검사했으면 직전 검사에서 무엇이 남았는지를 첫 줄로 올린다
  const left = changes && !broken.length ? changes.rows.filter((row) => !DONE.includes(row.kind)).length : null;
  // 미달이던 자리가 통과한 것과, 잴 수 없던 자리가 이번에 처음 통과한 것은 따로 센다. 둘을 합치면 고친 건수가 부풀려진다
  const by = (kind) => changes.rows.filter((row) => row.kind === kind).length;
  if (left !== null) {
    parts = [t('다시 볼 항목 {0}건', { 0: left }), t('미달 해소 {0}건', { 0: by('fixed') })];
    if (by('cleared')) parts.push(t('새 통과 {0}건', { 0: by('cleared') }));
  }
  $('result-headline').textContent = parts.join(' · ');
  $('result-headline').hidden = false;
  $('result-partial').hidden = !broken.length;
  $('partial-note').textContent = broken.length ? t('{0} 검사는 실패해 건수와 점수에 넣지 않았습니다. 같은 화면을 다시 검사하세요.', { 0: broken.map((stage) => STAGE[stage]).join(' · ') }) : '';
  const note = $('result-score-note');
  note.hidden = false;
  const previous = left !== null && before ? countsOf(before).score.score : null;
  note.textContent = counts.score.score === null
    ? t('검사를 모두 마치지 못했거나 측정한 대상이 없어 점수를 매기지 않았습니다.')
    : (previous === null ? '' : t('자동 검사 {0}점 → {1}점. ', { 0: previous, 1: counts.score.score }))
      + t('{score}점은 자동으로 검사할 수 있는 항목의 통과율입니다. 직접 확인 {0}건과 수동 점검 항목은 점수에 포함하지 않습니다.', { score: counts.score.score, 0: counts.score.undeterminable });
  $('filter-title').hidden = left === null;
};

// 고른 검사가 모두 실패한 결과. 건수 · 점수 · 전달 버튼 대신 무엇이 실패했는지와 다시 검사할 길을 보여 준다
const paintFailure = (report) => {
  failure = report;
  const rows = ['contrast', 'axe'].filter((stage) => report.scope[stage]).map((stage) => {
    const row = el('div');
    const state = el('dd');
    state.append(tag('fail', t('측정 실패')));
    const message = report.errors.find((error) => (error.stage === 'axe' ? 'axe' : 'contrast') === stage)?.message;
    if (message) state.append(el('span', 'failed-why', message));
    row.append(el('dt', '', STAGE[stage]), state);
    return row;
  });
  $('failed-scope').replaceChildren(...rows);
};

const levelOf = () => (document.querySelector('input[name="level"]:checked').value === 'visible' ? VISIBLE_ONLY : AA);

// 예제의 주황 브랜드 색은 "고칠 수 없다고 합의한 색" 의 보기다. 예제를 검사할 때만 예외에 더한다
const SAMPLE_ALLOWED = '#ff6b00';
const options = (sample) => {
  const allowedColors = $('allowed').value.split(',').map((s) => s.trim()).filter(Boolean);
  if (sample && !allowedColors.includes(SAMPLE_ALLOWED)) allowedColors.push(SAMPLE_ALLOWED);
  return { ...levelOf(), allowedColors };
};

const SAMPLE_NAME = { before: t('예제 · 수정 전'), after: t('예제 · 수정 후') };

// CLI 의 JSON 보고서와 같은 뼈대로 묶는다. 서버 저장을 붙일 때도 이 모양을 그대로 보낸다
const buildReport = (job, contrast, axe, errors, initialOnly) => ({
  tool: 'a11y-lens',
  source: job.source,
  // 스타일시트를 따로 입힌 대상(ZIP · 주소)이면 무엇을 반영했는지 함께 남긴다. 받는 쪽이 결과의 범위를 알 수 있어야 한다
  ...(job.fetch ? { fetch: job.fetch } : {}),
  scannedAt: new Date().toISOString(),
  options: { contrast: job.options, axe: { rules: AXE_RULES.map((r) => r.id), skipped: AXE_SKIPPED } },
  // 고르지 않은 검사는 실패가 아니라 범위 밖이다. checks 의 false 와 구별해 남긴다
  scope: job.scope,
  status: errors.length ? (contrast || axe ? 'partial' : 'failed') : initialOnly ? 'limited' : 'complete',
  ...(initialOnly ? { coverage: 'initial-document-only' } : {}),
  errors,
  // 실행하지 못한 검사를 빈 결과로 대조하면 남은 문제가 전부 "해결" 로 보인다. 어떤 검사를 마쳤는지 남긴다
  checks: { contrast: Boolean(contrast), axe: Boolean(axe) },
  findings: contrast ? contrast.findings : [],
  scanned: contrast ? contrast.scanned : 0,
  axe,
});

// 직전 검사에서 걸렸던 자리. 이번 문서에 그 자리가 남았는지 runner 에 물어볼 목록이다
const probeOf = (report) => {
  if (!report) return [];
  const selectors = new Set(report.findings.filter((f) => f.verdict !== 'allowed').map((f) => f.selector));
  if (report.axe) for (const i of report.axe.issues) if (i.verdict !== 'allowed') selectors.add(i.selector);
  return [...selectors];
};

// 대조의 갈래. 미달 해소는 직전에 미달이던 자리가 기준을 넘은 것, 새 통과는 직전에 잴 수 없던 자리가 이번에 처음 통과한 것이다
const KIND = {
  fixed: { label: t('미달 해소'), cls: 'allowed' },
  cleared: { label: t('새 통과'), cls: 'allowed' },
  remaining: { label: t('추가 수정'), cls: 'undeterminable' },
  added: { label: t('신규 발견'), cls: 'fail' },
  missing: { label: t('요소 위치 확인 필요'), cls: 'missing' },
};
const DONE = ['fixed', 'cleared'];

const ratioText = (f) => (f.ratio === null ? t('측정 불가') : `${f.ratio} : 1`);

// 대조 한 줄. 명암비와 규칙 위반을 같은 네 갈래로 묶는다 — 외주사가 받는 목록이 한 벌이어야 한다
const contrastChanges = (before, after, probe) => {
  const d = diff(before.findings, after.findings);
  const r = recheck(d.fixed, (s) => probe.get(s)?.present === true);
  const rows = [];
  for (const f of r.fixed) {
    const now = probe.get(f.selector)?.measured;
    rows.push({ kind: f.verdict === 'undeterminable' ? 'cleared' : 'fixed', area: '명암비', selector: f.selector, text: f.text, from: ratioText(f), to: now ? `${now.ratio} : 1` : t('기준 통과'), fix: now ? { note: t('수정본에 실제 적용된 값입니다. 글자 {fg} · 바탕 {bg}.', { fg: now.fg, bg: now.bg }) } : null });
  }
  for (const m of d.remaining) {
    rows.push({ kind: 'remaining', area: '명암비', selector: m.after.selector, text: m.after.text, from: ratioText(m.before), to: ratioText(m.after), gained: m.gained, fix: fixOf(m.after) });
  }
  for (const f of d.added) rows.push({ kind: 'added', area: '명암비', selector: f.selector, text: f.text, from: t('없음'), to: ratioText(f), fix: fixOf(f) });
  for (const f of r.missing) rows.push({ kind: 'missing', area: '명암비', selector: f.selector, text: f.text, from: ratioText(f), to: t('요소 없음'), fix: { note: t('수정본에서 같은 자리를 찾지 못했습니다. 선택자가 바뀌었는지, 요소를 지웠는지 확인하세요. 지웠다면 옮겨 간 자리를 다시 검사해야 합니다.') } });
  return { rows, summary: d.summary };
};

const issueChanges = (before, after, probe) => {
  const d = diffIssues(before.axe.issues, after.axe.issues);
  const r = recheck(d.fixed, (s) => probe.get(s)?.present === true);
  const row = (kind, i, from, to, note) => ({ kind, area: i.rule, selector: i.selector, text: t(i.what), from, to, fix: note ? { note } : null });
  return {
    rows: [
      ...r.fixed.map((i) => row('fixed', i, t('위반'), t('통과'))),
      ...d.remaining.map((i) => row('remaining', i, t('위반'), t('위반'), i.reason)),
      ...d.added.map((i) => row('added', i, t('없음'), t('위반'), i.reason)),
      ...r.missing.map((i) => row('missing', i, t('위반'), t('요소 없음'), t('수정본에서 같은 자리를 찾지 못했습니다. 요소가 옮겨 갔다면 그 자리를 다시 확인하세요.'))),
    ],
    summary: d.summary,
  };
};

const ORDER = ['remaining', 'added', 'missing', 'fixed', 'cleared'];

const renderDiff = (before, after, probe) => {
  const box = $('compare');
  const list = $('compare-list');
  const counts = $('compare-counts');
  list.replaceChildren();
  counts.replaceChildren();
  changes = null;
  $('copy-request').disabled = false;
  if (!before) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  if (before.coverage === 'initial-document-only' || after.coverage === 'initial-document-only') {
    $('compare-note').textContent = t('한쪽 결과에는 초기 문서만 있어 실제 화면의 개선 여부를 비교할 수 없습니다.');
    return;
  }
  $('compare-note').textContent = t('1차: {source} → 2차: {0}. 같은 선택자(규칙 위반은 규칙 + 선택자)끼리 짝짓습니다. 합의된 예외는 양쪽에서 뺍니다.', { source: before.source, 0: after.source });
  const map = new Map((probe ?? []).map((p) => [p.selector, p]));
  const rows = [];
  const skipped = [];
  // 한쪽에서 고르지 않은 검사는 대조할 것이 없다. 골랐는데 실패한 것만 알린다
  const both = (name) => before.scope[name] && after.scope[name];
  if (before.checks.contrast && after.checks.contrast) rows.push(...contrastChanges(before, after, map).rows); else if (both('contrast')) skipped.push(t('명암비'));
  if (before.checks.axe && after.checks.axe) rows.push(...issueChanges(before, after, map).rows); else if (both('axe')) skipped.push(t('접근성 규칙'));
  rows.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  changes = { before, after, rows };

  for (const kind of ORDER) {
    const n = rows.filter((r) => r.kind === kind).length;
    counts.append(tag(KIND[kind].cls, `${KIND[kind].label} ${n}`));
  }
  for (const label of skipped) list.append(el('li', 'undeterminable', t('{label}: 한쪽 검사가 실패해 대조할 수 없습니다', { label })));
  if (!rows.length && !skipped.length) empty(list, t('두 검사 모두 걸린 자리가 없습니다.'));

  for (const r of rows) {
    const item = el('li', KIND[r.kind].cls);
    const details = el('details');
    const summary = el('summary');
    summary.append(el('span', 'kind', KIND[r.kind].label));
    summary.append(el('span', 'area', t(r.area)));
    summary.append(el('span', 'values', `${r.from} → ${r.to}${r.gained ? ` (${r.gained > 0 ? '+' : ''}${r.gained})` : ''}`));
    details.append(summary);
    details.append(el('p', 'detail', `“${r.text}”`));
    details.append(el('code', 'sel', r.selector));
    renderFix(details, r.fix);
    item.append(details);
    list.append(item);
  }
};

// 외주사에 보낼 수정 요청서. 대조가 있으면 남은·새로 생긴·재확인할 자리만, 없으면 이번 검사의 미달 전부를 적는다
const requestText = () => {
  if (!latest) return '';
  const lines = [t('웹 접근성 수정 요청'), t('검사 대상 · {source}', { source: latest.source }), t('검사 일시 · {0}', { 0: new Date(latest.scannedAt).toLocaleString(locale) })];
  const criteria = latest.options.contrast;
  if (latest.scope.contrast) lines.push(t('기준 · 본문 {minNormal} : 1 · 큰 글씨 {minLarge} : 1 (큰 글씨는 24px 이상, 굵으면 18.66px 이상)', { minNormal: criteria.minNormal, minLarge: criteria.minLarge }));
  if (latest.fetch) for (const n of fetchNotes(latest.fetch).filter((x) => x.warn)) lines.push(t('주의 · {text}', { text: n.text }));
  if (latest.coverage === 'initial-document-only') lines.push(t('검사 범위 · 초기 문서만 검사했습니다. 화면을 렌더링한 뒤 다시 검사해 주세요.'));
  else if (latest.checks.contrast && latest.scanned === 0) lines.push(t('명암비 · 측정할 글자가 없습니다.'));
  const items = [];
  if (changes) {
    for (const r of changes.rows.filter((x) => !DONE.includes(x.kind))) {
      items.push(`[${KIND[r.kind].label}] ${t(r.area)} · ${r.selector}\n   “${r.text}” ${r.from} → ${r.to}${r.fix?.note ? `\n   ${r.fix.note}` : ''}${r.fix?.css ? `\n${r.fix.css}` : ''}`);
    }
  } else {
    for (const f of latest.findings.filter((x) => x.verdict !== 'allowed')) {
      const fix = fixOf(f);
      items.push(t('[{0}] 명암비 · {selector}\n   “{text}” {1} (기준 {required}){2}{3}', { 0: VERDICT[f.verdict], selector: f.selector, text: f.text, 1: ratioText(f), required: f.required, 2: fix?.note ? `\n   ${fix.note}` : '', 3: fix?.css ? `\n${fix.css}` : '' }));
    }
    for (const i of latest.axe?.issues ?? []) {
      const fix = i.verdict === 'fail' ? fixFor(i.rule, i.html) : null;
      items.push(t('[기준 미달] {rule} · {selector}\n   {what}{0}{1}', { rule: i.rule, selector: i.selector, what: t(i.what), 0: i.reason ? `\n   ${i.reason}` : '', 1: fix ? t('\n   고치는 방법 · {note}', { note: fix.note }) : '' }));
    }
  }
  if (items.length) lines.push(...items.map((t, n) => `${n + 1}. ${t}`));
  else if (latest.status === 'complete') lines.push(t('검사한 범위에서 남은 자동 검사 항목이 없습니다.'));
  if (latest.errors.length) lines.push(t('실행 실패 · {0} 검사를 다시 실행해 주세요.', { 0: [...new Set(latest.errors.map((error) => error.stage === 'axe' ? t('접근성 규칙') : t('명암비')))].join(' · ') }));
  if (latest.axe?.review?.length) lines.push(t('사람이 확인할 규칙 항목 {length}건이 있습니다. 검사 결과에서 해당 위치를 확인하세요.', { length: latest.axe.review.length }));
  const ran = [latest.scope.contrast && t('명암비'), latest.scope.axe && t('axe 규칙')].filter(Boolean).join(' · ');
  lines.push(t('검사 범위 · 자동 검사({ran})만 포함합니다. 키보드 조작, 대체 텍스트의 내용, 스크린리더 발화, 200% 확대는 사람이 따로 확인해야 합니다.', { ran }));
  return lines.join('\n\n');
};

// ── 검사 프레임과 주고받기 ───────────────────────────────────────────────────
const resetRunner = () => {
  resetReviews();
  const blank = frame.cloneNode(false);
  blank.removeAttribute('src');
  frame.replaceWith(blank);
  frame = blank;
  runner = null;
};

const prepareRunner = () => {
  if (runner && (runner.rules || !scope.axe)) return runner.ready;
  if (runner) resetRunner();
  const next = { rules: scope.axe };
  next.ready = new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (runner === next) resetRunner();
      resolve(false);
    }, 15000);
    next.loaded = (rulesLoaded) => {
      next.rules = rulesLoaded;
      clearTimeout(timer);
      resolve(true);
    };
  });
  runner = next;
  frame.src = next.rules ? '/try/runner.html' : '/try/runner.html?contrast';
  return next.ready;
};

const frameFailure = (message) => ({
  contrast: null, axe: null, probe: [],
  errors: ['contrast', 'axe'].map((stage) => ({ stage, message })),
});

// 프레임에는 한 번에 한 건만 보낸다. 결과가 온 뒤에 다음 화면을 보낸다
const scanFrame = async (doc, job) => {
  if (!await prepareRunner()) return frameFailure(t('검사 엔진을 불러오지 못했습니다. 다시 검사해 주세요.'));
  return new Promise((done) => {
    counter += 1;
    const id = counter;
    const timer = setTimeout(() => {
      if (pending?.id !== id) return;
      pending = null;
      resetRunner();
      done(frameFailure(t('검사 프레임의 응답 시간이 지났습니다. 원본을 확인한 뒤 다시 검사해 주세요.')));
    }, 25000);
    pending = { id, done, timer };
    frame.contentWindow.postMessage({
      type: 'scan',
      id: counter,
      html: doc.html,
      styles: doc.styles,
      options: job.options,
      scope: job.scope,
      audit: job.scope.contrast ? AUDIT.toString() : null,
      runAxe: job.scope.axe ? RUN_AXE.toString() : null,
      rules: AXE_RULES.map((r) => r.id),
      probe: job.probe ?? [],
    }, '*');
  });
};

// 문서에서 따로 입혀야 할 스타일시트를 프레임에 묻는다. 남의 문서는 이 페이지가 아니라 샌드박스 안에서만 해석한다
const inspect = async (html, base) => {
  if (!await prepareRunner()) throw new Error(t('검사 엔진을 불러오지 못했습니다.'));
  return new Promise((done, reject) => {
    counter += 1;
    const id = counter;
    const timer = setTimeout(() => {
      if (inspecting?.id !== id) return;
      inspecting = null;
      resetRunner();
      reject(new Error(t('문서의 스타일시트를 확인하지 못했습니다. 잠시 뒤 다시 검사해 주세요.')));
    }, 15000);
    inspecting = { id, done, timer };
    frame.contentWindow.postMessage({ type: 'inspect', id: counter, html, base }, '*');
  });
};

window.addEventListener('message', (event) => {
  // 출처가 없는 샌드박스라 origin 대신 보낸 창으로 확인한다
  if (event.source !== frame.contentWindow) return;
  const data = event.data;
  if (data?.type === 'ready') {
    runner?.loaded(data.rulesLoaded);
    return;
  }
  if (data?.type === 'inspected' && inspecting?.id === data.id) {
    const { done } = inspecting;
    clearTimeout(inspecting.timer);
    inspecting = null;
    done(data);
    return;
  }
  if (data?.type !== 'result' || !pending || data.id !== pending.id) return;
  const { done } = pending;
  clearTimeout(pending.timer);
  pending = null;
  done(data);
});

// 프레임의 결과를 고른 범위로 추린다. 고르지 않은 검사는 결과에도 실패 목록에도 남기지 않는다
const reportOf = (data, job) => {
  const contrast = job.scope.contrast ? data.contrast : null;
  const axe = job.scope.axe && data.axe ? toIssues(data.axe, { allowedRules: [] }) : null;
  const errors = data.errors.filter((e) => job.scope[e.stage === 'axe' ? 'axe' : 'contrast']);
  return { contrast, axe, errors, report: buildReport(job, contrast, axe, errors, data.initialOnly) };
};

const showNotes = (report) => {
  const list = $('source-notes');
  list.replaceChildren();
  const initialOnly = report.coverage === 'initial-document-only';
  if (initialOnly || (report.checks.contrast && report.scanned === 0 && report.fetch?.scripts && report.fetch.mode !== 'rendered')) {
    const note = el('li', 'warn', initialOnly
      ? t('초기 문서에서 화면 내용을 찾지 못했습니다. 자바스크립트 실행 후 나타나는 본문은 현재 결과에 포함되지 않습니다. ')
      : t('이 문서에서 명암비를 측정할 글자를 찾지 못했습니다. 브라우저에는 글자가 보인다면 해당 화면을 가져와 검사하세요. '));
    const recover = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('렌더링된 화면 가져오기'));
    recover.type = 'button';
    recover.addEventListener('click', () => {
      go('source');
      $('url-rendered-import').click();
    });
    note.append(recover);
    list.append(note);
  }
  for (const n of report.fetch ? fetchNotes(report.fetch) : []) list.append(el('li', n.warn ? 'warn' : '', n.text));
};

const renderKwcag = (report) => {
  const { mapped, rows } = kwcagRows(report);
  const body = $('kwcag-rows');
  body.replaceChildren();
  for (const r of rows) {
    const row = el('tr');
    row.append(el('td', 'num', r.id), el('td', '', r.principle), el('td', '', r.title), el('td', r.state === 'fail' ? 'fail' : '', r.text));
    body.append(row);
  }
  $('kwcag-note').textContent = t('자동 검사 결과를 검사항목 33개에 대응시켰습니다. 기준 미달 {fail}개 항목, 사람이 확인할 항목 {manual}개. 대응은 이 도구의 해석이며 인증 심사의 판정이 아닙니다.{0}', { fail: mapped.summary.fail, manual: mapped.summary.manual, 0: mapped.outside ? t(' 지침에 직접 대응하는 항목이 없는 규칙의 위반 {outside}건은 아래 목록에만 있습니다.', { outside: mapped.outside }) : '' });
};

// 지난 방문의 같은 주소 검사와 견준 결과. 지난 기록에는 지문만 있어 고친 자리는 건수만 보여 준다
const renderBaseline = (found, score) => {
  const box = $('baseline');
  box.hidden = !found;
  if (!found) return;
  const when = new Date(found.at).toLocaleString(locale);
  const counts = $('baseline-counts');
  const list = $('baseline-list');
  counts.replaceChildren();
  list.replaceChildren();
  if (!found.sameScope) {
    $('baseline-note').textContent = t('{when} 검사와 검사 범위가 달라 견주지 않았습니다. 같은 범위로 다시 검사하면 비교합니다.', { when });
    return;
  }
  const moved = found.score !== null && score !== null ? t(' 점수 {score}점 → {0}점.', { score: found.score, 0: score })
    : found.rescored ? t(' 점수 계산 방식이 바뀌어 점수는 비교하지 않았습니다.') : '';
  $('baseline-note').textContent = t('{when} 에 이 브라우저에서 검사한 같은 주소와 견줬습니다.{moved} 지난 기록에는 자리의 지문만 남겨 고친 자리는 건수로만 보여 줍니다.', { when, moved });
  counts.append(tag('', t('고친 자리 {fixed}', { fixed: found.fixed })), tag('unknown', t('남은 자리 {length}', { length: found.remaining.length })), tag('fail', t('새로 생긴 자리 {length}', { length: found.added.length })));
  for (const mark of found.added.slice(0, 50)) {
    const item = el('li', 'fail');
    item.append(el('span', 'kind', t('신규 발견')), el('span', 'area', t(mark.area)), el('code', 'sel', mark.selector));
    list.append(item);
  }
  if (!found.added.length) empty(list, t('새로 생긴 자리가 없습니다.'));
};

const paintReport = (report, before, probe) => {
  const contrast = report.checks.contrast ? { findings: report.findings, scanned: report.scanned } : null;
  $('preview-title').textContent = t('검사 대상 화면 · {source}', { source: report.source });
  const initialOnly = report.coverage === 'initial-document-only';
  boardSource = sourceOf(report);
  renderSummary(contrast, report.axe, report.errors, report.fetch, initialOnly, countsOf(report).score);
  renderKwcag(report);
  $('baseline').hidden = true;
  showNotes(report);
  if (report.scope.contrast) renderContrast(contrast);
  if (report.scope.axe) {
    renderIssues($('issues'), report.axe?.issues, initialOnly ? t('초기 문서에서 발견한 위반은 없습니다. 렌더링된 화면을 가져와 규칙을 다시 검사하세요.') : t('켠 규칙에 걸리는 자리가 없습니다.'));
    renderIssues($('review'), report.axe?.review, t('규칙 검사에서 사람에게 넘긴 자리가 없습니다.'));
  }
  renderDiff(before, report, probe);
  renderHeadline(report, before);
  latest = report;
  const manual = $('step-next').querySelector('a[href*="/checklist/"]');
  manual.href = `/checklist/#target=${encodeURIComponent(report.source)}`;
  indexResultRows(report.scope);
  filterResults();
  const noted = noteRecheck(report);
  if (noted) $('board-sent').textContent = t('보드에 있던 {0}건에 재검사 결과를 적었습니다.', { 0: noted });
};

// 같은 회차의 상세를 다시 열어도 직전 회차의 기준 보고서를 유지한다.
const previousReport = (key) => {
  const entry = history.get(key);
  if (!entry) return null;
  return entry.generation === generation ? entry.before : entry.report;
};

// 화면 하나를 검사해 결과 칸을 채운다. 붙여넣기 · 예제 · ZIP 의 한 화면 · 주소로 받아 온 문서가 모두 이 길을 탄다
const show = async (doc) => {
  const before = previousReport(doc.key);
  const job = { source: doc.source, options: options(doc.sample), scope: { ...scope }, fetch: doc.fetch, probe: probeOf(before) };
  status.textContent = t('{source} 검사 중…', { source: doc.source });
  frame.hidden = false;
  $('preview-empty').hidden = true;
  const data = await scanFrame(doc, job);
  const { errors, report } = reportOf(data, job);
  retryDoc = doc;
  const recordKey = `${generation}:${doc.key}`;
  if (!recordIds.has(recordKey)) recordIds.set(recordKey, `${runId}:${recordIds.size}`);
  const record = { id: recordIds.get(recordKey), kind: doc.sample ? 'sample' : doc.key.startsWith('zip:') ? 'zip' : doc.key.startsWith('url:') ? 'url' : 'html', key: doc.key, report, before, probe: data.probe };
  if (report.status === 'failed') {
    // 실패한 검사는 직전 검사로 남기지 않는다. 다음 검사가 빈 결과와 대조되면 남은 문제가 전부 해결로 보인다
    paintFailure(report);
    $('work-save-note').textContent = rememberWork(record).saved ? t('최근 작업에는 실패로 남겼습니다. 건수와 점수는 남기지 않았습니다.') : '';
    status.textContent = t('{source} 검사를 완료하지 못했습니다.', { source: doc.source });
    return report;
  }
  paintReport(report, before, data.probe);
  if (data.id && report.status !== 'failed' && !data.initialOnly) {
    enableReviews(data.id);
  }
  history.set(doc.key, { report, generation, before });
  // 주소 검사는 다른 날의 검사와도 견준다. 질의 문자열이 있는 주소의 열쇠는 탭마다 달라 남기지 않는다
  if (doc.key.startsWith('url:') && report.status === 'complete' && !/\/[0-9a-f]{64}$/.test(doc.key)) {
    const score = countsOf(report).score.score;
    const found = await againstBaseline(doc.key, report, score).catch(() => null);
    if (latest === report && !before) renderBaseline(found, score);
  }
  const kept = rememberWork(record);
  $('work-save-note').textContent = kept.saved && kept.resumed ? t('검사 요약을 최근 작업에 남겼습니다. 원본은 보관하지 않습니다.') : t('브라우저 저장 공간이 부족하거나 차단되어 일부 기록을 남기지 못했습니다. 필요한 결과는 보고서로 받아주세요.');
  $('download').disabled = false;
  if (errors.length) status.textContent = t('{source} 검사 일부가 실패했습니다.', { source: doc.source });
  else if (report.coverage === 'initial-document-only') status.textContent = t('{source} 초기 문서만 검사했습니다. 렌더링된 화면을 확인해 주세요.', { source: doc.source });
  else status.textContent = t('{source} 검사를 마쳤습니다.', { source: doc.source });
  return report;
};

// ── 단계 ────────────────────────────────────────────────────────────────────
const STEPS = ['scope', 'source', 'result'];
const go = (name) => {
  for (const step of STEPS) $(`step-${step}`).hidden = step !== name;
  const at = STEPS.indexOf(name);
  for (const item of $('steps').children) {
    const i = STEPS.indexOf(item.dataset.step);
    // "이어서 확인" 은 결과와 같은 화면에 있다
    const current = i === at;
    if (current) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
    item.classList.toggle('kms-stepper__step--current', current);
    item.classList.toggle('done', i !== -1 && i < at);
  }
  // 화면이 바뀐 것을 스크린리더와 키보드 사용자가 알도록 새 단계의 제목으로 초점을 옮긴다
  $(`step-${name}-title`).focus();
  if (name === 'source') prepareSource();
};

const recap = () => {
  const parts = [];
  if (scope.contrast) parts.push(t('명암비(본문 {minNormal} : 1 · 큰 글씨 {minLarge} : 1)', { minNormal: levelOf().minNormal, minLarge: levelOf().minLarge }));
  if (scope.axe) parts.push(t('접근성 규칙 {length}개', { length: AXE_RULES.length }));
  return t('검사 범위 · {0}', { 0: parts.join(' + ') });
};

// 기준 문구의 숫자는 엔진의 상수에서 가져온다. 문구에 따로 적으면 기준을 바꿀 때 화면만 옛 값으로 남는다
$('level-aa').textContent = t('본문 {minNormal} : 1, 큰 글씨 {minLarge} : 1. 외주 검수에 쓰는 기준입니다.', { minNormal: AA.minNormal, minLarge: AA.minLarge });
$('level-visible').textContent = t('본문과 큰 글씨 모두 {minNormal} : 1. 자체 서비스에서 크게 깨진 자리만 먼저 찾을 때 씁니다.', { minNormal: VISIBLE_ONLY.minNormal });

$('scope-contrast').addEventListener('change', () => { $('level-box').disabled = !$('scope-contrast').checked; });

$('to-source').addEventListener('click', () => {
  const next = { contrast: $('scope-contrast').checked, axe: $('scope-axe').checked };
  if (!next.contrast && !next.axe) {
    $('scope-status').textContent = t('검사 항목을 하나 이상 골라 주세요.');
    $('scope-contrast').focus();
    return;
  }
  $('scope-status').textContent = '';
  scope = next;
  $('scope-recap').textContent = recap();
  go('source');
});
$('back-scope').addEventListener('click', () => go('scope'));
$('restart').addEventListener('click', () => go('scope'));
// 다시 검사는 결과 위와 목록 끝 두 곳에서 시작할 수 있다
for (const id of ['again', 'again-end']) {
  $(id).addEventListener('click', () => {
    $('recheck-context').hidden = false;
    $('recheck-context').textContent = t('같은 대상의 수정본을 넣어주세요. 같은 경로와 선택자끼리 직전 결과와 비교합니다. 검사 범위를 바꾸면 공통으로 검사한 항목만 비교합니다.');
    go('source');
  });
}
// 넓은 화면에서는 범위와 수치를 펼쳐 두고, 좁은 화면에서는 접어 수정할 항목이 먼저 보이게 한다
$('result-numbers').open = matchMedia('(min-width: 48rem)').matches;
// 내보내기 묶음은 Esc 로 닫고 연 자리로 초점을 돌려보낸다
$('export-menu').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !$('export-menu').open) return;
  $('export-menu').open = false;
  $('export-menu').querySelector('summary').focus();
});
$('to-next').addEventListener('click', () => {
  for (const item of $('steps').children) {
    if (item.dataset.step === 'next') item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
    item.classList.toggle('kms-stepper__step--current', item.dataset.step === 'next');
    item.classList.toggle('done', item.dataset.step !== 'next');
  }
  $('next-title').focus();
});

// ── 대상 ────────────────────────────────────────────────────────────────────
const KINDS = ['zip', 'url', 'html', 'sample'];
const kind = () => document.querySelector('input[name="kind"]:checked').value;
const sourceStatus = $('source-status');

// 실행할 대상이 정해졌을 때만 프레임을 준비해 검사 버튼에서 기다리는 시간을 줄인다.
const prepareSource = () => {
  if ($('step-source').hidden) return;
  const which = kind();
  if (which === 'sample' || (which === 'html' && $('html').value) || (which === 'zip' && zip)) {
    prepareRunner();
  }
};
$('html').addEventListener('input', prepareSource);
const showKind = () => {
  for (const k of KINDS) $(`kind-${k}`).hidden = k !== kind();
  // 주소 검사는 자기 버튼으로 시작한다(동의 창을 거친다). 그 자리가 비어 있으면 누를 것이 없다
  runButton.hidden = kind() === 'url';
  // 계정에 저장하는 것은 넣은 파일이 있는 검사뿐이다. 주소 검사는 자기 기록이 따로 남고, 예제는 남길 것이 없다
  const saveArea = document.getElementById('save-area');
  if (saveArea) saveArea.hidden = kind() !== 'zip' && kind() !== 'html';
  sourceStatus.textContent = '';
  prepareSource();
};
for (const radio of document.querySelectorAll('input[name="kind"]')) radio.addEventListener('change', showKind);

termRows('zip-limits', [
  [t('형식'), t('ZIP 한 개. 암호가 걸린 ZIP 은 읽지 않습니다')],
  [t('개수'), t('HTML 화면 {pages}개까지 검사합니다. 넘으면 얕은 폴더의 화면부터 고릅니다', { pages: LIMITS.pages })],
  [t('용량'), t('ZIP 은 {0}, 화면과 스타일시트는 파일당 {1} 까지', { 0: sizeText(LIMITS.zip), 1: sizeText(LIMITS.perFile) })],
  [t('제외'), t('node_modules · dist · build · .git 폴더, 스크립트가 그리는 화면, 그림 · 글꼴')],
]);

// 고른 ZIP. 목록만 읽어 두고 화면은 검사할 때 푼다
let zip = null;

// 로그인이 켜진 빌드에서만 채운다. 회원이 아니면 가입을 권하는 창을 띄우고 false 를 준다
let memberGate = null;

const pickZip = async (file) => {
  zip = null;
  $('zip-picked').hidden = true;
  if (memberGate && !(await memberGate())) {
    sourceStatus.textContent = t('ZIP 파일 검사는 회원가입 후 사용할 수 있습니다. HTML 붙여넣기와 예제 화면은 가입 없이 쓸 수 있습니다.');
    return;
  }
  if (!/\.zip$/i.test(file.name)) {
    sourceStatus.textContent = t('{name} 은 ZIP 이 아닙니다. 사이트 폴더를 ZIP 으로 묶어 넣어 주세요.', { name: file.name });
    return;
  }
  if (file.size > LIMITS.zip) {
    sourceStatus.textContent = t('{name} 이 {0} 입니다. ZIP 은 {1} 까지 받습니다. 화면과 스타일만 다시 묶어 주세요.', { name: file.name, 0: sizeText(file.size), 1: sizeText(LIMITS.zip) });
    return;
  }
  sourceStatus.textContent = t('ZIP 의 목록을 읽는 중입니다…');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const entries = listZip(bytes);
    const { pages, more } = pagesOf(entries);
    const bar = (id, value, max, text) => {
      $(id).max = max;
      $(id).value = Math.min(value, max);
      $(`${id}-text`).textContent = text;
    };
    $('zip-picked').hidden = false;
    $('zip-name').textContent = file.name;
    bar('zip-pages', pages.length, LIMITS.pages, t('{length} / {pages}개{0}', { length: pages.length, pages: LIMITS.pages, 0: more ? t(' · {more}개는 한도를 넘어 뺐습니다', { more }) : '' }));
    bar('zip-bytes', file.size, LIMITS.zip, `${sizeText(file.size)} / ${sizeText(LIMITS.zip)}`);
    if (!pages.length) {
      sourceStatus.textContent = t('ZIP 안에 HTML 화면이 없습니다. .html 파일이 든 폴더를 묶어 주세요.');
      return;
    }
    zip = { name: file.name, bytes, byPath: new Map(entries.map((e) => [e.path, e])), pages, more };
    prepareSource();
    sourceStatus.textContent = t('화면 {length}개를 찾았습니다. "검사하기" 를 누르면 시작합니다.', { length: pages.length });
  } catch (error) {
    sourceStatus.textContent = error instanceof ZipError ? error.message : t('ZIP 을 읽지 못했습니다. 다시 골라 주세요.');
  }
};

$('pick-zip').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (file) await pickZip(file);
  event.target.value = '';
});
droppable($('drop-zip'), (dropped) => {
  if (dropped.files[0]) pickZip(dropped.files[0]);
});

const textOf = async (entry) => decodeText(await readEntry(zip.bytes, entry));

// ZIP 의 화면 하나를 검사할 문서로 만든다. 화면이 부르는 스타일시트를 같은 ZIP 에서 찾아 함께 넘긴다
const zipDoc = async (page) => {
  if (page.size > LIMITS.perFile) throw new ZipError(t('{path} 이 {0} 입니다. 화면 하나는 {1} 까지 읽습니다.', { path: page.path, 0: sizeText(page.size), 1: sizeText(LIMITS.perFile) }));
  const html = await textOf(page);
  const found = await inspect(html, baseOf(page.path));
  const styles = [];
  let applied = 0;
  for (const href of found.sheets) {
    const entry = findSheet(zip.byPath, href, page.path);
    // ZIP 에 없거나 너무 큰 스타일시트는 비워 두고 개수로 알린다
    const css = entry && entry.size <= LIMITS.perFile ? await textOf(entry).catch(() => null) : null;
    styles.push(css);
    if (css !== null) applied += 1;
  }
  const imports = found.imports + styles.reduce((n, css) => n + (css?.match(/@import\b/gi)?.length ?? 0), 0);
  const fetch = { stylesFound: found.sheets.length, stylesApplied: applied, imports, scripts: found.scripts, frames: found.frames };
  return { html, styles, fetch, source: page.path, key: `zip:${page.path}` };
};

const count = (report, verdict) => report.findings.filter((f) => f.verdict === verdict).length;

// 화면 목록의 한 줄. 이름 버튼과 건수 칸을 채우고 버튼을 돌려준다. ZIP 과 주소 여러 개 검사가 같은 표를 쓴다
const fillPageRow = (row, head, doc, report) => {
  const open = el('button', 'kms-btn kms-btn--secondary kms-btn--small', doc.source);
  open.type = 'button';
  open.addEventListener('click', async () => {
    if (busy) return;
    for (const b of $('pages').tBodies[0].querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === open));
    setBusy(true, t('선택한 화면의 상세 결과를 확인하고 있습니다.'));
    try { await show(doc); } finally { setBusy(false); }
  });
  head.append(open);
  const cell = (text, cls) => row.append(el('td', cls || '', text));
  cell(report.scope.contrast ? report.checks.contrast ? String(report.scanned) : t('실행 실패') : '–');
  cell(report.scope.contrast && report.checks.contrast ? String(count(report, 'fail')) : '–');
  cell(report.scope.contrast && report.checks.contrast ? String(count(report, 'undeterminable')) : '–');
  cell(report.scope.axe ? report.axe ? String(report.axe.issues.filter((x) => x.verdict === 'fail').length) : t('실행 실패') : '–');
  const missed = doc.fetch.stylesFound - doc.fetch.stylesApplied;
  cell(doc.fetch.stylesFound ? t('{stylesApplied} / {stylesFound}개 반영{0}', { stylesApplied: doc.fetch.stylesApplied, stylesFound: doc.fetch.stylesFound, 0: missed ? t(' · 수치 주의') : '' }) : t('바깥 스타일시트 없음'), missed ? 'warn' : '');
  return open;
};

// ZIP 은 화면을 모두 한 번씩 재어 표로 보여 주고, 첫 화면의 상세를 연다. 표에서 고르면 그 화면을 다시 잰다 —
// 미리보기 프레임이 하나라 상세를 보려면 그 화면을 다시 그려야 한다
const runZip = async () => {
  const box = $('pages-box');
  const body = $('pages').tBodies[0];
  body.replaceChildren();
  box.hidden = false;
  $('pages-note').textContent = t('{name} 의 화면 {length}개입니다.{0} 화면 이름을 누르면 그 화면의 상세 결과를 엽니다.', { name: zip.name, length: zip.pages.length, 0: zip.more ? t(' 한도를 넘은 {more}개는 검사하지 않았습니다.', { more: zip.more }) : '' });
  const docs = [];
  for (const [i, page] of zip.pages.entries()) {
    status.textContent = t('{length}개 중 {0}번째 화면을 검사하는 중입니다…', { length: zip.pages.length, 0: i + 1 });
    $('scan-label').textContent = status.textContent;
    $('scan-progress').hidden = false;
    $('scan-progress').max = zip.pages.length;
    $('scan-progress').value = i;
    const row = el('tr');
    const head = el('th');
    head.scope = 'row';
    row.append(head);
    body.append(row);
    try {
      const doc = await zipDoc(page);
      const job = { source: doc.source, options: options(false), scope: { ...scope }, fetch: doc.fetch };
      const { report, errors } = reportOf(await scanFrame(doc, job), job);
      if (report.status !== 'failed') history.set(doc.key, { report, generation, before: previousReport(doc.key) });
      const open = fillPageRow(row, head, doc, report);
      open.disabled = busy;
      if (report.coverage === 'initial-document-only') head.append(el('span', 'hint', t(' · 초기 문서만 검사됨')));
      if (errors.length) row.append(el('td', 'warn', t('검사 일부 실패')));
      docs.push({ doc, open, report });
    } catch (error) {
      head.textContent = page.path;
      const cell = el('td', 'warn', error instanceof ZipError ? error.message : t('이 화면을 읽지 못했습니다.'));
      cell.colSpan = 5;
      row.append(cell);
    }
    $('scan-progress').value = i + 1;
  }
  if (!docs.length) {
    status.textContent = t('검사할 수 있는 화면이 없었습니다.');
    return;
  }
  docs[0].open.setAttribute('aria-pressed', 'true');
  await show(docs[0].doc);
  saver?.({ kind: 'zip', name: zip.name, bytes: zip.bytes, reports: docs.map((d) => d.report) });
};

// 주소 여러 개를 이어 검사한 결과를 ZIP 과 같은 표로 보여 준다. 화면 이름을 누르면 받아 둔 문서로 상세를 다시 연다
const listScanned = (note, entries) => {
  const body = $('pages').tBodies[0];
  body.replaceChildren();
  $('pages-box').hidden = false;
  $('pages-note').textContent = note;
  for (const { doc, report, failed } of entries) {
    const row = el('tr');
    const head = el('th');
    head.scope = 'row';
    row.append(head);
    body.append(row);
    if (!report) {
      head.textContent = doc.source;
      const cell = el('td', 'warn', failed || t('이 화면을 검사하지 못했습니다.'));
      cell.colSpan = 5;
      row.append(cell);
      continue;
    }
    fillPageRow(row, head, doc, report);
  }
  // 지금 결과 칸에 보이는 것은 마지막으로 검사한 화면이다
  const opens = body.querySelectorAll('button');
  opens[opens.length - 1]?.setAttribute('aria-pressed', 'true');
};

// 검사 한 건의 공통 진입점. 주소 검사(url-scan.js)도 받아 온 문서를 이 함수로 넘긴다
// remote: { styles: 받아 온 바깥 스타일시트, fetch: 받아 온 범위, done: 결과를 받은 뒤 부를 함수 }
// 저장을 켠 검사의 결과를 계정에 남기는 길. 서버가 켜진 빌드에서 로그인했을 때만 생긴다(save.js)
let saver = null;

const start = (html, source, remote = null, after = null) => {
  if (busy) return false;
  generation += 1;
  $('pages-box').hidden = true;
  $('result-recap').textContent = recap();
  go('result');
  setBusy(true);
  $('scan-progress').hidden = true;
  show({ html, source, styles: remote?.styles, fetch: remote?.fetch, key: remote ? `url:${remote.key ?? source}` : source, sample: remote?.sample })
    .then((report) => {
      remote?.done?.(report);
      after?.(report);
    })
    .catch(() => {
      status.textContent = t('검사를 마치지 못했습니다. 원본을 확인한 뒤 다시 시도해 주세요.');
      remote?.failed?.();
    })
    .finally(() => setBusy(false));
  return true;
};

runButton.addEventListener('click', async () => {
  if (pending || busy) return;
  const which = kind();
  if (which === 'sample') {
    const key = $('sample').value;
    generation += 1;
    $('pages-box').hidden = true;
    $('result-recap').textContent = recap();
    go('result');
    setBusy(true, t('예제 화면의 명암비와 접근성 규칙을 검사하고 있습니다.'));
    $('scan-progress').hidden = true;
    // 수정 전 · 후 예제는 같은 화면의 1차 · 2차다. 같은 열쇠로 묶어 대조한다
    try { await show({ html: SAMPLES[key], source: SAMPLE_NAME[key], key: 'sample', sample: true }); }
    finally { setBusy(false); }
    if (openSampleReview && !$('document-review').hidden) {
      openSampleReview = false;
      $('document-review').open = true;
    }
    return;
  }
  if (which === 'html') {
    const html = $('html').value.trim();
    if (!html) {
      sourceStatus.textContent = t('검사할 HTML 을 넣어 주세요.');
      $('html').focus();
      return;
    }
    // 붙여넣은 글자를 그대로 원본으로 남긴다. 화면에 보인 것과 서버에 남는 것이 같아야 한다
    const source = $('html').dataset.rendered === 'true' ? t('렌더링된 화면 HTML') : t('붙여넣은 HTML');
    start(html, source, null, (report) => report && saver?.({ kind: 'html', name: `${source}.html`, bytes: new TextEncoder().encode(html), reports: [report] }));
    return;
  }
  if (!zip) {
    if (memberGate && !(await memberGate())) return;
    sourceStatus.textContent = t('검사할 ZIP 을 먼저 넣어 주세요.');
    $('pick-zip').focus();
    return;
  }
  generation += 1;
  $('result-recap').textContent = recap();
  go('result');
  setBusy(true, t('ZIP 안의 화면을 하나씩 검사하고 있습니다.'));
  try { await runZip(); } finally { setBusy(false); }
});

$('download').addEventListener('click', () => latest && download('a11y-lens-report.json', JSON.stringify(latest, null, 2)));
$('download-html').addEventListener('click', async () => {
  const report = latest;
  const comparison = changes;
  if (!report) return;
  try {
    const { renderHtmlReport } = await import('./report-export.js');
    if (latest === report) download('a11y-lens-report.html', renderHtmlReport(report, comparison), 'text/html;charset=utf-8');
  } catch {
    status.textContent = t('HTML 보고서를 만들지 못했습니다. 다시 시도하거나 JSON 보고서를 받아 주세요.');
  }
});
$('copy-request').addEventListener('click', () => copyText(requestText(), status, t('수정 요청서를 복사했습니다.')));

// 실패한 검사는 넣었던 문서 그대로 다시 돌린다. 대상을 다시 고르게 하지 않는다
for (const id of ['retry-scan', 'retry-partial']) {
  $(id).addEventListener('click', async () => {
    if (busy || !retryDoc) return;
    setBusy(true, t('같은 화면을 다시 검사하고 있습니다.'));
    $('scan-progress').hidden = true;
    try { await show(retryDoc); } finally { setBusy(false); }
    $('step-result-title').focus();
  });
}
$('change-source').addEventListener('click', () => go('source'));

// 인쇄용 보고서와 개선 보드는 같은 탭의 상세 결과를 읽는다. 대조한 줄은 따로 넘긴다(선택자 · 규칙만)
const handOver = () => {
  const rows = changes ? changes.rows.map((r) => ({ kind: r.kind, area: r.area, selector: r.selector })) : null;
  return writeSession(SESSION_KEYS.compared, latest ? { scannedAt: latest.scannedAt, beforeAt: changes?.before.scannedAt ?? null, rows } : null);
};
$('open-report').addEventListener('click', () => {
  if (!latest) return;
  if (!handOver()) {
    status.textContent = t('브라우저 저장 공간이 막혀 있어 결과를 넘기지 못했습니다. HTML 보고서를 받아 주세요.');
    return;
  }
  location.href = '/report/';
});
// 보드에는 이 화면에서 바로 더한다. 저장 직전에 다시 세어, 그 사이 다른 탭에서 보드가 바뀌었어도 버튼에 적힌 수보다 많이 넣지 않는다
for (const choice of document.querySelectorAll('input[name="board-scope"]')) choice.addEventListener('change', showBoardPlan);
$('to-board').addEventListener('click', () => {
  if (!latest) return;
  const plan = boardPlan();
  const sent = $('board-sent');
  if (!plan.additions.length) {
    showBoardPlan();
    return;
  }
  // 같은 화면을 다시 검사한 결과면 있던 줄에 재검사 결과를 적는다. 담당자와 작업 상태는 그대로 둔다
  noteRecheck(latest);
  const merged = mergeBoard(read(KEYS.board, []), plan.additions);
  if (!write(KEYS.board, merged.items)) {
    sent.textContent = t('브라우저 저장 공간이 막혀 있어 보드에 남기지 못했습니다. ');
    return;
  }
  const parts = [];
  if (plan.duplicate) parts.push(t('이미 추가한 항목 {0}건', { 0: plan.duplicate }));
  parts.push(t('보드에 {0}건을 추가했습니다.', { 0: merged.added }));
  if (plan.overflow) parts.push(t('{0}건은 자리가 없어 담지 못했습니다.', { 0: plan.overflow }));
  showBoardPlan();
  sent.textContent = parts.join(' · ');
  $('board-open').focus();
});
$('download-badge').addEventListener('click', () => {
  if (!latest) return;
  const { score } = countsOf(latest);
  download('a11y-lens-badge.svg', badgeSvg(score.score, score.grade), 'image/svg+xml');
  status.textContent = score.score === null ? t('검사를 모두 마치지 못해 점수 없는 배지를 받았습니다.') : t('자동 검사 점수 {score}점 배지를 받았습니다. 점수는 통과율이며 준수 인증이 아닙니다.', { score: score.score });
});

// 색각 시뮬레이션은 미리보기 프레임 바깥에서 입힌다. 검사한 문서와 측정값은 건드리지 않는다
$('vision').addEventListener('change', () => {
  frame.style.filter = $('vision').value ? `url(#vision-${$('vision').value})` : '';
});

showKind();
// 주소 검사는 서버가 켜진 빌드에만 있다. 그 빌드는 이 표시를 달고, #kind-url 안에 입력 칸과 동의 창을 넣는다
let homeAddress = '';
if (document.querySelector('meta[name="a11y-lens-api"]')) {
  const account = import('/lib/api.js').then((api) => api.fetchMe()).catch(() => null);
  import('/try/url-scan.js').then((m) => m.init({ start, inspect, prepareRunner, listScanned }, account, homeAddress));
  import('/try/share.js').then((m) => m.init(account, () => latest)).catch(() => {});
  import('/try/save.js').then((m) => m.init(account)).then((save) => { saver = save; });
  // 문이 준비되기 전에 넣은 ZIP 이 그냥 지나가지 않게, 모듈을 기다리는 문을 먼저 걸어 둔다
  const gate = import('/try/member.js').then((m) => m.init(account));
  memberGate = async () => (await gate)();
}

const query = new URLSearchParams(location.search);
const requestedKind = query.get('kind');
if (query.get('resume') !== '1' && KINDS.includes(requestedKind)) {
  document.querySelector(`input[name="kind"][value="${requestedKind}"]`).checked = true;
  showKind();
  $('scope-recap').textContent = recap();
  go('source');
  const transfer = new URLSearchParams(location.hash.slice(1));
  // 홈의 "예제 결과 보기" 는 검사까지 돌려 결과를 바로 연다
  if (requestedKind === 'sample' && ['structure', 'result'].includes(query.get('view'))) {
    openSampleReview = query.get('view') === 'structure';
    runButton.click();
  }
  if (requestedKind === 'sample' && query.get('view') === 'compare') {
    // 수정 전을 먼저 검사하고 이어서 수정 후를 검사해 네 갈래 대조까지 보여 준다
    $('sample').value = 'before';
    runButton.click();
    const next = setInterval(() => {
      if (busy || !latest) return;
      clearInterval(next);
      $('sample').value = 'after';
      runButton.click();
    }, 200);
  }
  const address = transfer.get('url');
  if (requestedKind === 'url' && address && document.getElementById('url')) {
    $('url').value = address;
    const intent = takeSession(SESSION_KEYS.urlStart);
    if (intent && intent === transfer.get('start')) homeAddress = address;
    window.history.replaceState(null, '', location.pathname + location.search);
  }
}

if (query.get('resume') === '1') {
  const work = currentWork();
  if (work) {
    scope = { ...work.report.scope };
    $('scope-contrast').checked = scope.contrast;
    $('scope-axe').checked = scope.axe;
    $('level-box').disabled = !scope.contrast;
    const level = work.report.options.contrast.minNormal === VISIBLE_ONLY.minNormal ? 'visible' : 'aa';
    document.querySelector(`input[name="level"][value="${level}"]`).checked = true;
    $('allowed').value = (work.report.options.contrast.allowedColors ?? []).join(', ');
    document.querySelector(`input[name="kind"][value="${work.kind}"]`).checked = true;
    showKind();
    $('result-recap').textContent = recap();
    $('scope-recap').textContent = recap();
    history.set(work.key, { report: work.report, generation: -1, before: work.before });
    paintReport(work.report, work.before, work.probe);
    $('pages-box').hidden = true;
    frame.hidden = true;
    $('preview-empty').hidden = false;
    status.textContent = t('같은 탭에 남은 마지막 상세 결과를 불러왔습니다. 원본은 보관하지 않았습니다.');
    setBusy(false);
    go('result');
  } else {
    $('scope-status').textContent = t('이 탭에는 이어 볼 상세 결과가 없습니다. 검사 요약은 최근 작업에서 볼 수 있고, 원본을 다시 넣어 새 검사를 시작할 수 있습니다.');
  }
}

