import { AXE_RULES } from '../engine/axe.js';

const ruleNames = new Map(AXE_RULES.map((entry) => [entry.id, entry.ko]));
const VERDICT = { fail: '기준 미달', undeterminable: '직접 확인', allowed: '합의된 예외' };
const CHANGE = { remaining: '계속 확인', added: '신규 발견', missing: '요소 재확인', fixed: '개선 확인' };
const IMPACT = { critical: '매우 높음', serious: '높음', moderate: '보통', minor: '낮음' };
const STATUS = { complete: '검사 완료', partial: '일부 검사 실패', failed: '검사 실패', limited: '검사 범위 제한' };

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
));
const number = (value) => Number.isFinite(value) ? String(value) : '—';
const date = (value) => {
  const stamp = new Date(value);
  return Number.isNaN(stamp.getTime()) ? '기록 없음' : stamp.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false }) + ' KST';
};

function targetName(report) {
  if (report.fetch?.url) {
    try {
      const target = new URL(report.fetch.url);
      return target.host + target.pathname;
    } catch { return '주소로 검사한 화면'; }
  }
  return String(report.source || '검사 화면').split(/[?#]/, 1)[0];
}

// 속성값, 복합 함수 등 원본 데이터가 들어갈 수 있는 선택자는 파일에 싣지 않는다.
function location(value) {
  const path = String(value || '').replace(/\[[^\[\]]*\]/g, '[속성]');
  if (!path || path.length > 700 || !/^[\p{L}\p{N}_#.:()\s>+~*→\-\[\]]+$/u.test(path)) return '원본 결과에서 위치 확인';
  return escape(path);
}

const verdict = (value) => Object.hasOwn(VERDICT, value) ? VERDICT[value] : '직접 확인';
const rule = (value) => ruleNames.has(value) ? value : '기타 규칙';
const color = (value) => /^(?:#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\))$/i.test(value) ? value : '확인 필요';

function table(caption, headings, rows) {
  return `<table><caption>${caption}</caption><thead><tr>${headings.map((h) => '<th scope="col">' + h + '</th>').join('')}</tr></thead><tbody>${rows.map((cells) => '<tr>' + cells.map((cell) => '<td>' + cell + '</td>').join('') + '</tr>').join('')}</tbody></table>`;
}

function contrastSection(report) {
  if (!report.scope.contrast) return '';
  let content;
  if (!report.checks.contrast) content = '<p>명암비 검사를 완료하지 못했습니다.</p>';
  else if (!report.scanned) content = '<p>측정할 텍스트 요소를 찾지 못했습니다.</p>';
  else {
    const rows = report.findings.map((f) => [
      verdict(f.verdict), '<code>' + location(f.selector) + '</code>',
      f.ratio === null ? '배경색을 확정할 수 없음' : number(f.ratio) + ' : 1',
      number(f.required) + ' : 1', color(f.fg) + ' / ' + color(f.bg),
    ]);
    const thresholds = report.options?.contrast;
    content = '<p>측정한 텍스트 요소 ' + number(report.scanned) + '개';
    if (thresholds) content += ' · 본문 기준 ' + number(thresholds.minNormal) + ' : 1 · 큰 글씨 기준 ' + number(thresholds.minLarge) + ' : 1';
    content += '.</p>';
    content += rows.length ? table('명암비를 확인할 요소', ['판정', '위치', '측정값', '적용 기준', '글자색 / 배경색'], rows) : '<p>측정한 텍스트 요소가 모두 설정한 명암비 기준을 충족했습니다.</p>';
  }
  return '<section><h2>명암비</h2>' + content + '</section>';
}

function rulesSection(report) {
  if (!report.scope.axe) return '';
  let content = '<p>접근성 규칙 검사를 완료하지 못했습니다.</p>';
  if (report.checks.axe && report.axe) {
    const issues = [...report.axe.issues, ...report.axe.review];
    const rows = issues.map((i) => [
      verdict(i.verdict), Object.hasOwn(IMPACT, i.impact) ? IMPACT[i.impact] : '미지정',
      escape(ruleNames.get(i.rule) ?? '원본 결과에서 규칙 확인') + '<br><code>' + rule(i.rule) + '</code>', '<code>' + location(i.selector) + '</code>',
    ]);
    content = '<p>검사한 규칙 ' + number(report.axe.rules.tested) + '개. 같은 규칙이 여러 요소에서 발견될 수 있습니다.</p>';
    content += rows.length ? table('접근성 규칙별 발견 위치', ['판정', '영향도', '확인할 사항', '위치'], rows) : '<p>검사한 범위에서 규칙 위반이나 추가 확인 항목을 찾지 못했습니다.</p>';
  }
  return '<section><h2>접근성 규칙</h2>' + content + '</section>';
}

function comparisonSection(current, changes) {
  if (!changes?.before || !Array.isArray(changes.rows)) return '';
  const before = changes.before;
  const rows = changes.rows.filter((row) => Object.hasOwn(CHANGE, row.kind)).map((row) => [
    CHANGE[row.kind], row.area === '명암비' ? '명암비' : rule(row.area), '<code>' + location(row.selector) + '</code>',
  ]);
  const scope = [];
  if (before.checks.contrast && current.checks.contrast) scope.push('명암비');
  if (before.checks.axe && current.checks.axe) scope.push('접근성 규칙');
  const summary = scope.length ? '두 번 모두 완료된 ' + scope.join('·') + ' 항목을 같은 위치끼리 대조했습니다.' : '양쪽에서 모두 완료된 검사 항목이 없어 대조할 수 없습니다.';
  return '<section><h2>재검사 비교</h2><p>' + escape(date(before.scannedAt)) + ' 결과와 비교. ' + summary + '</p>'
    + (rows.length ? table('이전 검사와 달라진 항목', ['변화', '검사 항목', '위치'], rows) : (scope.length ? '<p>비교 대상에서 확인할 항목이 없습니다.</p>' : '')) + '</section>';
}

export function renderHtmlReport(report, comparison = null) {
  const source = escape(targetName(report));
  const notes = [];
  if (report.coverage === 'initial-document-only') notes.push('초기 문서만 검사했습니다. 실제 화면의 렌더링 결과를 확인해야 합니다.');
  if (report.fetch?.mode === 'rendered') notes.push('클라우드 브라우저에서 렌더링된 화면을 검사했습니다.');
  if (report.fetch?.mode === 'static') notes.push('주소에서 받은 초기 HTML을 검사했습니다.');
  if (report.fetch?.stylesApplied < report.fetch?.stylesFound) notes.push('반영한 외부 스타일시트 ' + number(report.fetch.stylesApplied) + ' / ' + number(report.fetch.stylesFound) + '개. 누락된 스타일이 글자색과 배경색을 바꿀 수 있습니다.');
  if (report.fetch?.imports) notes.push('외부 @import ' + number(report.fetch.imports) + '건은 측정에서 제외했습니다.');
  if (report.fetch?.frames) notes.push('프레임 ' + number(report.fetch.frames) + '개의 내부 문서는 별도 검사가 필요합니다.');
  if (report.fetch?.scripts && report.fetch.mode !== 'rendered') notes.push('대상 문서의 스크립트 ' + number(report.fetch.scripts) + '개는 실행하지 않았습니다.');
  for (const failure of report.errors || []) notes.push((failure.stage === 'axe' ? '접근성 규칙' : '명암비') + ' 엔진에서 오류가 발생했습니다. 해당 범위는 다시 검사하세요.');
  const status = Object.hasOwn(STATUS, report.status) ? STATUS[report.status] : '검사 상태 확인 필요';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>웹 접근성 검사 보고서 · ${source}</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#192925;background:#fff;font:1rem/1.65 system-ui,sans-serif}main{max-width:66rem;margin:0 auto;padding:clamp(1rem,4vw,3rem)}h1{margin:.3rem 0 .8rem;font-size:clamp(1.6rem,4vw,2.6rem);line-height:1.25}h2{font-size:1.32rem;margin:0}section,footer{margin-top:2rem;border-top:1px solid #92a29d;padding-top:.8rem}header{border-top:4px solid #185e54;padding-top:.8rem}p{margin:.4rem 0}header,td,code{overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;table-layout:fixed;margin-top:.8rem}caption{text-align:left;font-weight:700}th,td{padding:.55rem .35rem;text-align:left;vertical-align:top;border-bottom:1px solid #b7c4bf}th{background:#edf2ef}code{white-space:normal;font-size:.92em}ul{padding-inline-start:1.3rem}@media(max-width:36rem){th,td{font-size:.87rem;padding:.4rem .15rem}}@media print{@page{margin:15mm}main{padding:0;max-width:none}h2,caption,thead{break-after:avoid}tr{break-inside:avoid}thead{display:table-header-group}}
</style></head><body><main>
<header><p>A11y Lens</p><h1>웹 접근성 검사 보고서</h1><p><strong>검사한 화면</strong> ${source}</p><p>${escape(date(report.scannedAt))} · ${status}</p></header>
${notes.length ? '<section><h2>측정 범위와 제한</h2><ul>' + notes.map((n) => '<li>' + n + '</li>').join('') + '</ul></section>' : ''}
${contrastSection(report)}${rulesSection(report)}${comparisonSection(report, comparison)}
<footer><p>이 보고서는 선택한 화면 한 개의 자동 검사 결과입니다. 키보드 조작과 스크린리더 안내는 실제 화면에서 확인하세요.</p></footer>
</main></body></html>`;
}
