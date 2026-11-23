'use strict';
// 검사 스튜디오. 판정·추천색·대조는 packages/core 의 빌드 산출물을 그대로 가져다 쓴다 — 잣대를 한 벌로 유지한다(지침 2장)
import {
  AUDIT, RUN_AXE, AXE_RULES, AXE_SKIPPED, toIssues, diff, diffIssues, recheck,
  suggestColor, suggestBacking, AA, VISIBLE_ONLY,
} from '/engine/index.js';
import { $, el, swatch, copyText, download } from '/lib/dom.js';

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
    <p><label>이름 <input type="text"></label></p>
    <button>신청하기</button>
  </main>
</body>
</html>`,
  blank: '',
};
const form = $('form');
const frame = $('target');
const runButton = $('run');
const status = $('status');

let ready = false;
let pending = null;
let counter = 0;
// 직전 검사. 1차·2차 대조에 쓴다 — 로그인을 붙이면 이 자리를 계정의 이력으로 바꾼다
let latest = null;
// 지금 화면에 보이는 대조 결과. 수정 요청서를 만들 때 쓴다
let changes = null;

const VERDICT = { fail: '기준 미달', undeterminable: '판단 불가', allowed: '합의된 예외' };

const empty = (list, text) => list.append(el('li', 'empty', text));

// 추천색·단색 받침을 CSS 한 덩이로 만든다. 선택자는 엔진이 낸 경로를 그대로 쓴다 — 외주사가 그 자리를 찾을 수 있다
const fixOf = (f) => {
  if (f.verdict === 'allowed') return null;
  if (f.ratio === null) {
    const back = suggestBacking(f.fg, f.required);
    if (!back) return { note: '그림·그라데이션 위 글자입니다. 글자색과 바탕을 함께 조정한 뒤 다시 재세요.' };
    return {
      note: `그림·그라데이션은 위치마다 밝기가 달라 글자색만으로는 통과를 보장할 수 없습니다. 글자 뒤에 단색 받침을 깔고 실제 화면에서 다시 재세요. 받침 ${back.hex} 기준 ${back.ratio} : 1 입니다.`,
      css: `${f.selector} {\n  background-color: ${back.hex};\n}`,
    };
  }
  const s = suggestColor(f.fg, f.bg, f.required);
  if (!s) return { note: '바탕을 유지한 채로는 기준을 넘는 글자색이 없습니다. 바탕색도 함께 바꿔야 합니다.' };
  return {
    note: `바탕 ${f.bg} 를 그대로 두고 가장 가까운 글자색입니다. 예상 ${s.ratio} : 1 (기준 ${f.required}).`,
    hex: s.hex,
    css: `${f.selector} {\n  color: ${s.hex};\n}`,
  };
};

const renderFix = (item, fix) => {
  if (!fix) return;
  const box = el('div', 'fix');
  const note = el('p', 'detail');
  if (fix.hex) note.append(swatch(fix.hex), `추천색 ${fix.hex} · `);
  note.append(fix.note);
  box.append(note);
  if (fix.css) {
    box.append(el('pre', 'snippet', fix.css));
    const button = el('button', 'small secondary', 'CSS 복사');
    button.type = 'button';
    button.addEventListener('click', () => copyText(fix.css, status, 'CSS 를 복사했습니다.'));
    box.append(button);
  }
  item.append(box);
};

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
    renderFix(item, fixOf(f));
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
  source: job.source,
  // 주소 검사면 서버가 받아 온 문서에서 무엇을 반영했는지 함께 남긴다. 받는 쪽이 결과의 범위를 알 수 있어야 한다
  ...(job.fetch ? { fetch: job.fetch } : {}),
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

// 직전 검사에서 걸렸던 자리. 이번 문서에 그 자리가 남았는지 runner 에 물어볼 목록이다
const probeOf = (report) => {
  if (!report) return [];
  const selectors = new Set(report.findings.filter((f) => f.verdict !== 'allowed').map((f) => f.selector));
  if (report.axe) for (const i of report.axe.issues) if (i.verdict !== 'allowed') selectors.add(i.selector);
  return [...selectors];
};

const KIND = {
  fixed: { label: '개선 확인', cls: 'allowed' },
  remaining: { label: '계속 확인', cls: 'undeterminable' },
  added: { label: '신규 발견', cls: 'fail' },
  missing: { label: '요소 재확인', cls: 'missing' },
};

const ratioText = (f) => (f.ratio === null ? '잴 수 없음' : `${f.ratio} : 1`);

// 대조 한 줄. 명암비와 규칙 위반을 같은 네 갈래로 묶는다 — 외주사가 받는 목록이 한 벌이어야 한다
const contrastChanges = (before, after, probe) => {
  const d = diff(before.findings, after.findings);
  const r = recheck(d.fixed, (s) => probe.get(s)?.present === true);
  const rows = [];
  for (const f of r.fixed) {
    const now = probe.get(f.selector)?.measured;
    rows.push({ kind: 'fixed', area: '명암비', selector: f.selector, text: f.text, from: ratioText(f), to: now ? `${now.ratio} : 1` : '기준 통과', fix: now ? { note: `수정본에 실제 적용된 값입니다. 글자 ${now.fg} · 바탕 ${now.bg}.` } : null });
  }
  for (const m of d.remaining) {
    rows.push({ kind: 'remaining', area: '명암비', selector: m.after.selector, text: m.after.text, from: ratioText(m.before), to: ratioText(m.after), gained: m.gained, fix: fixOf(m.after) });
  }
  for (const f of d.added) rows.push({ kind: 'added', area: '명암비', selector: f.selector, text: f.text, from: '없음', to: ratioText(f), fix: fixOf(f) });
  for (const f of r.missing) rows.push({ kind: 'missing', area: '명암비', selector: f.selector, text: f.text, from: ratioText(f), to: '요소 없음', fix: { note: '수정본에서 같은 자리를 찾지 못했습니다. 선택자가 바뀌었는지, 요소를 지웠는지 확인하세요. 지웠다면 옮겨 간 자리를 다시 검사해야 합니다.' } });
  return { rows, summary: d.summary };
};

const issueChanges = (before, after, probe) => {
  const d = diffIssues(before.axe.issues, after.axe.issues);
  const r = recheck(d.fixed, (s) => probe.get(s)?.present === true);
  const row = (kind, i, from, to, note) => ({ kind, area: i.rule, selector: i.selector, text: i.what, from, to, fix: note ? { note } : null });
  return {
    rows: [
      ...r.fixed.map((i) => row('fixed', i, '위반', '통과')),
      ...d.remaining.map((i) => row('remaining', i, '위반', '위반', i.reason)),
      ...d.added.map((i) => row('added', i, '없음', '위반', i.reason)),
      ...r.missing.map((i) => row('missing', i, '위반', '요소 없음', '수정본에서 같은 자리를 찾지 못했습니다. 요소가 옮겨 갔다면 그 자리를 다시 확인하세요.')),
    ],
    summary: d.summary,
  };
};

const ORDER = ['remaining', 'added', 'missing', 'fixed'];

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
  $('compare-note').textContent = `1차: ${before.source} → 2차: ${after.source}. 같은 선택자(규칙 위반은 규칙 + 선택자)끼리 짝짓습니다. 합의된 예외는 양쪽에서 뺍니다.`;
  const map = new Map((probe ?? []).map((p) => [p.selector, p]));
  const rows = [];
  const skipped = [];
  if (before.checks.contrast && after.checks.contrast) rows.push(...contrastChanges(before, after, map).rows); else skipped.push('명암비');
  if (before.checks.axe && after.checks.axe) rows.push(...issueChanges(before, after, map).rows); else skipped.push('접근성 규칙');
  rows.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  changes = { before, after, rows };

  for (const kind of ORDER) {
    const n = rows.filter((r) => r.kind === kind).length;
    counts.append(el('span', 'chip ' + KIND[kind].cls, `${KIND[kind].label} ${n}`));
  }
  for (const label of skipped) list.append(el('li', 'undeterminable', `${label}: 한쪽 검사가 실패해 대조할 수 없습니다`));
  if (!rows.length && !skipped.length) empty(list, '두 검사 모두 걸린 자리가 없습니다.');

  for (const r of rows) {
    const item = el('li', KIND[r.kind].cls);
    const details = el('details');
    const summary = el('summary');
    summary.append(el('span', 'kind', KIND[r.kind].label));
    summary.append(el('span', 'area', r.area));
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
  const lines = ['웹 접근성 수정 요청', `검사 대상 · ${latest.source}`, `검사 일시 · ${new Date(latest.scannedAt).toLocaleString('ko-KR')}`];
  const opts = latest.options.contrast;
  lines.push(`기준 · 본문 ${opts.minNormal} : 1 · 큰 글씨 ${opts.minLarge} : 1 (큰 글씨는 24px 이상, 굵으면 18.66px 이상)`);
  const items = [];
  if (changes) {
    for (const r of changes.rows.filter((x) => x.kind !== 'fixed')) {
      items.push(`[${KIND[r.kind].label}] ${r.area} · ${r.selector}\n   “${r.text}” ${r.from} → ${r.to}${r.fix?.note ? `\n   ${r.fix.note}` : ''}${r.fix?.css ? `\n${r.fix.css}` : ''}`);
    }
  } else {
    for (const f of latest.findings.filter((x) => x.verdict !== 'allowed')) {
      const fix = fixOf(f);
      items.push(`[${VERDICT[f.verdict]}] 명암비 · ${f.selector}\n   “${f.text}” ${ratioText(f)} (기준 ${f.required})${fix?.note ? `\n   ${fix.note}` : ''}${fix?.css ? `\n${fix.css}` : ''}`);
    }
    for (const i of latest.axe?.issues ?? []) items.push(`[기준 미달] ${i.rule} · ${i.selector}\n   ${i.what}${i.reason ? `\n   ${i.reason}` : ''}`);
  }
  lines.push(...(items.length ? items.map((t, n) => `${n + 1}. ${t}`) : ['남은 자동 검사 항목이 없습니다.']));
  lines.push('검사 범위 · 자동 검사(명암비 · axe 규칙)만 포함합니다. 키보드 조작, 대체 텍스트의 내용, 스크린리더 발화, 200% 확대는 사람이 따로 확인해야 합니다.');
  return lines.join('\n\n');
};

// 검사 한 건을 프레임에 보낸다. 붙여넣은 HTML 과 주소로 받아 온 문서가 같은 길을 탄다
// remote 는 주소 검사일 때만 온다 — { styles: 받아 온 바깥 스타일시트, fetch: 받아 온 범위, done: 결과를 받은 뒤 부를 함수 }
const start = (html, source, remote = null) => {
  if (!ready) {
    status.textContent = '검사 엔진을 불러오는 중입니다…';
    return false;
  }
  counter += 1;
  pending = { id: counter, options: options(), source, fetch: remote?.fetch, done: remote?.done };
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
    probe: probeOf(latest),
    styles: remote?.styles,
  }, '*');
  return true;
};

// 받아 온 문서에서 따로 받아야 할 스타일시트를 프레임에 묻는다. 남의 문서는 이 페이지가 아니라 샌드박스 안에서만 해석한다
let inspecting = null;
const inspect = (html, base) => new Promise((done) => {
  counter += 1;
  inspecting = { id: counter, done };
  frame.contentWindow.postMessage({ type: 'inspect', id: counter, html, base }, '*');
});

const run = () => {
  const html = $('html').value.trim();
  if (!html && ready) {
    status.textContent = '검사할 HTML 을 넣어 주세요.';
    $('html').focus();
    return;
  }
  start(html, SAMPLE_NAME[$('sample').value] ?? '직접 입력');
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
  if (data?.type === 'inspected' && inspecting?.id === data.id) {
    inspecting.done(data);
    inspecting = null;
    return;
  }
  if (data?.type !== 'result' || !pending || data.id !== pending.id) return;
  const axe = data.axe ? toIssues(data.axe, { allowedRules: [] }) : null;
  renderSummary(data.contrast, axe, data.errors);
  renderContrast(data.contrast);
  renderIssues($('issues'), axe && axe.issues, '켠 규칙에 걸리는 자리가 없습니다.');
  renderIssues($('review'), axe && axe.review, '규칙 검사에서 사람에게 넘긴 자리가 없습니다.');
  const report = buildReport(pending, data.contrast, axe, data.errors);
  renderDiff(latest, report, data.probe);
  latest = report;
  $('download').disabled = false;
  runButton.disabled = false;
  status.textContent = data.errors.length ? '검사 일부가 실패했습니다.' : '검사를 마쳤습니다.';
  pending.done?.(report);
});

const loadSample = () => {
  const key = $('sample').value;
  $('html').value = SAMPLES[key];
  // 수정 전 예제의 주황 브랜드 색은 "고칠 수 없다고 합의한 색"의 보기다
  $('allowed').value = key === 'blank' ? '' : '#ff6b00';
};

$('sample').addEventListener('change', () => {
  loadSample();
  if ($('sample').value !== 'blank') run();
});
$('download').addEventListener('click', () => latest && download('a11y-lens-report.json', JSON.stringify(latest, null, 2)));
$('copy-request').addEventListener('click', () => copyText(requestText(), status, '수정 요청서를 복사했습니다.'));
form.addEventListener('submit', (event) => {
  event.preventDefault();
  run();
});

loadSample();
// 프레임이 먼저 떠서 준비 신호를 놓쳤을 수 있다. 직접 물어본다
const ping = () => { if (!ready) frame.contentWindow.postMessage({ type: 'ping' }, '*'); };
frame.addEventListener('load', ping);
ping();

// 주소 검사는 로그인이 켜진 빌드에만 있다. 꺼진 빌드에는 이 표시도, 불러올 파일이 부를 서버도 없다
if (document.querySelector('meta[name="a11y-lens-api"]')) {
  import('/try/url-scan.js').then((m) => m.init({ start, inspect, isReady: () => ready }));
}
