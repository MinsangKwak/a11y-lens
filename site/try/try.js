'use strict';
// 체험 페이지. 판정은 packages/core 의 빌드 산출물을 그대로 가져다 쓴다 — 잣대를 한 벌로 유지한다(지침 2장)
import { AUDIT, RUN_AXE, AXE_RULES, AXE_SKIPPED, toIssues, diff, diffIssues, AA, VISIBLE_ONLY } from '/engine/index.js';

// 예제 화면. 결과 수치는 엔진이 매번 다시 잰다 — 여기 적힌 기대값은 없다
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
    <p>이름 <input type="text"></p>
    <button></button>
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
  .note { color: #595959; }
  .faded { color: #595959; }
  .brand { color: #ff6b00; font-weight: 700; }
  .card { background: #f3f4f6; padding: 16px; border-radius: 8px; }
  .card small { color: #595959; font-size: 13px; }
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
    <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='40'%3E%3Crect width='120' height='40' fill='%23f59e0b'/%3E%3C/svg%3E" width="120" height="40" alt="가을 이벤트 배너">
    <p><label>이름 <input type="text"></label></p>
    <button>신청하기</button>
  </main>
</body>
</html>`,
  blank: '',
};

const $ = (id) => document.getElementById(id);
const form = $('form');
const frame = $('target');
const runButton = $('run');
const status = $('status');

let ready = false;
let pending = null;
let counter = 0;
// 직전 검사. 1차·2차 대조에 쓴다 — 로그인을 붙이면 이 자리를 계정의 이력으로 바꾼다
let latest = null;

// 결과는 전부 textContent 로 그린다 — 검사 대상의 글귀와 HTML 조각을 페이지에 해석시키지 않는다
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const swatch = (color) => {
  const s = el('span', 'swatch');
  s.style.background = color;
  s.setAttribute('aria-hidden', 'true');
  return s;
};

const VERDICT = { fail: '기준 미달', undeterminable: '판단 불가', allowed: '합의된 예외' };

const empty = (list, text) => list.append(el('li', 'empty', text));

const renderContrast = (result) => {
  const list = $('contrast');
  list.replaceChildren();
  if (!result) return empty(list, '명암비 검사를 실행하지 못했습니다.');
  if (!result.findings.length) return empty(list, `글자 ${result.scanned}개 모두 기준을 넘었습니다.`);
  for (const f of result.findings) {
    const item = el('li', f.verdict);
    const head = el('div', 'head');
    head.append(el('span', '', VERDICT[f.verdict]));
    head.append(el('span', 'tag', f.ratio === null ? '바탕을 단일 색으로 잴 수 없음' : `${f.ratio} : 1 (기준 ${f.required}${f.large ? ', 큰 글씨' : ''})`));
    item.append(head);
    item.append(el('p', 'detail', `“${f.text}”`));
    const colors = el('p', 'detail');
    colors.append(swatch(f.fg), `글자 ${f.fg}`);
    if (f.bg) colors.append('  ', swatch(f.bg), `바탕 ${f.bg}`);
    colors.append(`  · ${Math.round(f.font.px * 10) / 10}px ${f.font.weight}`);
    item.append(colors);
    item.append(el('code', 'sel', f.selector));
    list.append(item);
  }
};

const renderIssues = (list, items, none) => {
  list.replaceChildren();
  if (!items) return empty(list, '접근성 규칙 검사를 실행하지 못했습니다.');
  if (!items.length) return empty(list, none);
  for (const i of items) {
    const item = el('li', i.verdict);
    const head = el('div', 'head');
    head.append(el('span', '', i.what));
    head.append(el('span', 'tag', `${i.rule} · ${i.impact}`));
    item.append(head);
    if (i.reason) item.append(el('p', 'detail', i.reason));
    item.append(el('code', 'sel', i.selector));
    list.append(item);
  }
};

const renderSummary = (contrast, axe, errors) => {
  const box = $('summary');
  box.replaceChildren();
  const chip = (cls, text) => box.append(el('span', 'chip ' + cls, text));
  if (contrast) {
    const count = (v) => contrast.findings.filter((f) => f.verdict === v).length;
    chip('', `글자 ${contrast.scanned}개 검사`);
    chip('fail', `명암비 미달 ${count('fail')}`);
    chip('unknown', `판단 불가 ${count('undeterminable')}`);
    if (count('allowed')) chip('', `예외 ${count('allowed')}`);
  }
  if (axe) {
    chip('fail', `규칙 위반 ${axe.issues.filter((i) => i.verdict === 'fail').length}`);
    chip('', `규칙 ${axe.rules.tested}개 실행`);
  }
  for (const e of errors) chip('fail', `${e.stage === 'axe' ? '규칙' : '명암비'} 검사 실패: ${e.message}`);
};

const options = () => {
  const base = $('level').value === 'visible' ? VISIBLE_ONLY : AA;
  const allowedColors = $('allowed').value.split(',').map((s) => s.trim()).filter(Boolean);
  return { ...base, allowedColors };
};

const SAMPLE_NAME = { before: '예제 · 수정 전', after: '예제 · 수정 후', blank: '직접 입력' };

// CLI 의 JSON 보고서와 같은 뼈대로 묶는다. 서버 저장을 붙일 때도 이 모양을 그대로 보낸다
const buildReport = (job, contrast, axe, errors) => ({
  tool: 'a11y-lens',
  source: SAMPLE_NAME[job.sample] ?? '직접 입력',
  scannedAt: new Date().toISOString(),
  options: { contrast: job.options, axe: { rules: AXE_RULES.map((r) => r.id), skipped: AXE_SKIPPED } },
  status: errors.length ? (contrast || axe ? 'partial' : 'failed') : 'complete',
  errors,
  // 실행하지 못한 검사를 빈 결과로 대조하면 남은 문제가 전부 "해결" 로 보인다. 어떤 검사를 마쳤는지 남긴다
  checks: { contrast: Boolean(contrast), axe: Boolean(axe) },
  findings: contrast ? contrast.findings : [],
  scanned: contrast ? contrast.scanned : 0,
  axe,
});

const renderDiff = (before, after) => {
  const box = $('compare');
  const list = $('compare-list');
  list.replaceChildren();
  if (!before) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  $('compare-note').textContent = `1차: ${before.source} → 2차: ${after.source}`;
  const c = before.checks.contrast && after.checks.contrast ? diff(before.findings, after.findings).summary : null;
  const a = before.checks.axe && after.checks.axe ? diffIssues(before.axe.issues, after.axe.issues).summary : null;
  const skipped = (label) => list.append(el('li', 'undeterminable', `${label}: 한쪽 검사가 실패해 대조할 수 없습니다`));
  const line = (label, s) => {
    const item = el('li', s.after ? 'fail' : 'allowed');
    const head = el('div', 'head');
    head.append(el('span', '', `${label} ${s.before}건 중 ${s.fixed}건 해결`));
    head.append(el('span', 'tag', `남음 ${s.after - s.added} · 신규 ${s.added}`));
    item.append(head);
    list.append(item);
  };
  if (c) line('명암비', c); else skipped('명암비');
  if (a) line('접근성 규칙', a); else skipped('접근성 규칙');
};

const download = () => {
  if (!latest) return;
  const blob = new Blob([JSON.stringify(latest, null, 2)], { type: 'application/json' });
  const link = el('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'a11y-lens-report.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

const run = () => {
  if (!ready) {
    status.textContent = '검사 엔진을 불러오는 중입니다…';
    return;
  }
  const html = $('html').value.trim();
  if (!html) {
    status.textContent = '검사할 HTML 을 넣어 주세요.';
    $('html').focus();
    return;
  }
  counter += 1;
  pending = { id: counter, options: options(), sample: $('sample').value };
  runButton.disabled = true;
  status.textContent = '검사 중…';
  frame.contentWindow.postMessage({
    type: 'scan',
    id: counter,
    html,
    options: pending.options,
    audit: AUDIT.toString(),
    runAxe: RUN_AXE.toString(),
    rules: AXE_RULES.map((r) => r.id),
  }, '*');
};

window.addEventListener('message', (event) => {
  // 출처가 없는 샌드박스라 origin 대신 보낸 창으로 확인한다
  if (event.source !== frame.contentWindow) return;
  const data = event.data;
  if (data?.type === 'ready') {
    ready = true;
    status.textContent = '';
    if (!pending) run();
    return;
  }
  if (data?.type !== 'result' || !pending || data.id !== pending.id) return;
  const axe = data.axe ? toIssues(data.axe, { allowedRules: [] }) : null;
  renderSummary(data.contrast, axe, data.errors);
  renderContrast(data.contrast);
  renderIssues($('issues'), axe && axe.issues, '켠 규칙에 걸리는 자리가 없습니다.');
  renderIssues($('review'), axe && axe.review, '규칙 검사에서 사람에게 넘긴 자리가 없습니다.');
  const report = buildReport(pending, data.contrast, axe, data.errors);
  renderDiff(latest, report);
  latest = report;
  $('download').disabled = false;
  runButton.disabled = false;
  status.textContent = data.errors.length ? '검사 일부가 실패했습니다.' : '검사를 마쳤습니다.';
});

const loadSample = () => {
  const key = $('sample').value;
  $('html').value = SAMPLES[key];
  // 수정 전 예제의 주황 브랜드 색은 "고칠 수 없다고 합의한 색"의 보기다
  $('allowed').value = key === 'blank' ? '' : '#ff6b00';
};

$('sample').addEventListener('change', () => {
  loadSample();
// 프레임이 먼저 떠서 준비 신호를 놓쳤을 수 있다. 직접 물어본다
const ping = () => { if (!ready) frame.contentWindow.postMessage({ type: 'ping' }, '*'); };
frame.addEventListener('load', ping);
ping();
  if ($('sample').value !== 'blank') run();
});
$('download').addEventListener('click', download);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  run();
});

loadSample();
// 프레임이 먼저 떠서 준비 신호를 놓쳤을 수 있다. 직접 물어본다
const ping = () => { if (!ready) frame.contentWindow.postMessage({ type: 'ping' }, '*'); };
frame.addEventListener('load', ping);
ping();
