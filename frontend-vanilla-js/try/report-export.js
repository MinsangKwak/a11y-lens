'use strict';
// 검사 결과를 전달용 보고서로 옮긴다. 먼저 글자로만 된 모형(reportModel)을 만들고, 그 모형을 HTML 파일이나 화면으로 그린다.
// 모형에는 선택자 · 규칙 · 측정값만 넣는다. 글귀, 마크업, 입력값, 주소의 질의 문자열은 넣지 않는다.
import { AXE_RULES } from '../engine/axe.js';
import { kwcagReport, KWCAG_VERSION } from '../engine/kwcag.js';
import { gradeOf, scoreOf } from '../engine/score.js';
import { safeLocation } from '../lib/share-shape.js';
import { t, lang, locale } from '../lib/i18n.js';

const ruleNames = new Map(AXE_RULES.map((entry) => [entry.id, entry.ko]));
const VERDICT = { fail: t('기준 미달'), undeterminable: t('직접 확인'), allowed: t('합의된 예외') };
const CHANGE = { remaining: t('추가 수정'), added: t('신규 발견'), missing: t('요소 위치 확인 필요'), fixed: t('미달 해소'), cleared: t('새 통과') };
const IMPACT = { critical: t('매우 높음'), serious: t('높음'), moderate: t('보통'), minor: t('낮음') };
const STATUS = { complete: t('검사 완료'), partial: t('일부 검사 실패'), failed: t('검사 실패'), limited: t('검사 범위 제한') };
const GRADE = { good: t('양호'), fair: t('보완 필요'), poor: t('미흡'), none: t('점수 없음') };

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
));
const number = (value) => Number.isFinite(value) ? String(value) : '—';
const date = (value) => {
  const stamp = new Date(value);
  return Number.isNaN(stamp.getTime()) ? t('기록 없음') : stamp.toLocaleString(locale, { timeZone: 'Asia/Seoul', hour12: false }) + ' KST';
};

function targetName(report) {
  if (report.fetch?.url) {
    try {
      const target = new URL(report.fetch.url);
      return target.host + target.pathname;
    } catch { return t('주소로 검사한 화면'); }
  }
  return String(report.source || t('검사 화면')).split(/[?#]/, 1)[0];
}

// 속성값, 복합 함수 등 원본 데이터가 들어갈 수 있는 선택자는 파일에 싣지 않는다.
const location = (value) => ({ code: safeLocation(value) || t('원본 결과에서 위치 확인') });
const verdict = (value) => Object.hasOwn(VERDICT, value) ? VERDICT[value] : t('직접 확인');
const rule = (value) => ruleNames.has(value) ? value : t('기타 규칙');
const color = (value) => /^(?:#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\))$/i.test(value) ? value : t('확인 필요');

// 건수와 점수. 계정 기록 · 배지 · 공유 화면이 같은 값을 쓴다
export function countsOf(report) {
  const of = (v) => report.findings.filter((f) => f.verdict === v).length;
  // 공유용으로 줄인 보고서는 잘린 목록 대신 원래 건수를 함께 싣는다
  const fail = report.counts?.fail ?? of('fail');
  const undeterminable = report.counts?.undeterminable ?? of('undeterminable');
  const issues = report.axe?.issues.filter((i) => i.verdict === 'fail').length ?? 0;
  const score = scoreOf({
    scanned: report.scope.contrast && report.checks.contrast ? report.scanned : null,
    fail, undeterminable, review: report.axe?.review.length ?? 0,
    rules: report.scope.axe && report.checks.axe && report.axe ? report.axe.rules : null,
  });
  // 일부만 검사한 결과에는 점수를 붙이지 않는다. 실패한 쪽을 뺀 평균이 통과처럼 읽힌다
  const usable = report.status === 'complete';
  return { scanned: report.scanned, fail, undeterminable, issues, score: usable ? score : { ...score, score: null, grade: 'none' } };
}

function contrastSection(report) {
  if (!report.scope.contrast) return null;
  const section = { title: t('명암비'), lines: [], table: null };
  if (!report.checks.contrast) section.lines.push(t('명암비 검사를 완료하지 못했습니다.'));
  else if (!report.scanned) section.lines.push(t('측정할 텍스트 요소를 찾지 못했습니다.'));
  else {
    const rows = report.findings.map((f) => [
      verdict(f.verdict), location(f.selector),
      f.ratio === null ? t('배경색을 확정할 수 없음') : number(f.ratio) + ' : 1',
      number(f.required) + ' : 1', color(f.fg) + ' / ' + color(f.bg),
    ]);
    const thresholds = report.options?.contrast;
    let line = t('측정한 텍스트 요소 {0}개', { 0: number(report.scanned) });
    if (thresholds) line += t(' · 본문 기준 {0} : 1 · 큰 글씨 기준 {1} : 1', { 0: number(thresholds.minNormal), 1: number(thresholds.minLarge) });
    section.lines.push(line + '.');
    if (rows.length) section.table = { caption: t('명암비를 확인할 요소'), headings: [t('판정'), t('위치'), t('측정값'), t('적용 기준'), t('글자색 / 배경색')], rows };
    else section.lines.push(t('측정한 텍스트 요소가 모두 설정한 명암비 기준을 충족했습니다.'));
  }
  return section;
}

function rulesSection(report) {
  if (!report.scope.axe) return null;
  const section = { title: t('접근성 규칙'), lines: [], table: null };
  if (!report.checks.axe || !report.axe) {
    section.lines.push(t('접근성 규칙 검사를 완료하지 못했습니다.'));
    return section;
  }
  const rows = [...report.axe.issues, ...report.axe.review].map((i) => [
    verdict(i.verdict), Object.hasOwn(IMPACT, i.impact) ? IMPACT[i.impact] : t('미지정'),
    [ruleNames.has(i.rule) ? t(ruleNames.get(i.rule)) : t('원본 결과에서 규칙 확인'), { code: rule(i.rule) }], location(i.selector),
  ]);
  section.lines.push(t('검사한 규칙 {0}개. 같은 규칙이 여러 요소에서 발견될 수 있습니다.', { 0: number(report.axe.rules.tested) }));
  if (rows.length) section.table = { caption: t('접근성 규칙별 발견 위치'), headings: [t('판정'), t('영향도'), t('확인할 사항'), t('위치')], rows };
  else section.lines.push(t('검사한 범위에서 규칙 위반이나 추가 확인 항목을 찾지 못했습니다.'));
  return section;
}

const KWCAG_STATE = {
  fail: (row) => t('기준 미달 {fail}건{0}', { fail: row.fail, 0: row.review ? t(' · 직접 확인 {review}건', { review: row.review }) : '' }),
  review: (row) => t('직접 확인 {review}건', { review: row.review }),
  clear: () => t('자동 검사에서 걸린 자리 없음'),
  manual: () => t('사람이 확인'),
  'not-run': () => t('검사하지 않음'),
};

// KWCAG 2.2 검사항목별 표. 화면과 보고서가 같은 줄을 쓴다
export function kwcagRows(report) {
  const mapped = kwcagReport(report);
  return {
    mapped,
    rows: mapped.rows.map((row) => ({ id: row.item.id, principle: t(row.item.principle), title: t(row.item.title), state: row.state, text: KWCAG_STATE[row.state](row) })),
  };
}

function kwcagSection(report) {
  const { mapped, rows } = kwcagRows(report);
  const lines = [
    t('자동 검사 결과를 한국형 웹 콘텐츠 접근성 지침 {KWCAG_VERSION}의 검사항목 33개에 대응시킨 표입니다. 대응은 이 도구의 해석이며 인증 심사의 판정이 아닙니다.', { KWCAG_VERSION }),
    t('기준 미달 {fail}개 항목 · 직접 확인 {review}개 항목 · 자동 검사에서 걸린 자리 없음 {clear}개 항목 · 사람이 확인할 항목 {manual}개{0}.', { fail: mapped.summary.fail, review: mapped.summary.review, clear: mapped.summary.clear, manual: mapped.summary.manual, 0: mapped.summary['not-run'] ? t(' · 검사하지 않은 항목 {0}개', { 0: mapped.summary['not-run'] }) : '' }),
  ];
  if (mapped.outside) lines.push(t('지침에 직접 대응하는 항목이 없는 규칙(확대 제한 등)의 위반 {outside}건은 접근성 규칙 표에만 있습니다.', { outside: mapped.outside }));
  return { title: t('KWCAG {KWCAG_VERSION} 항목별 결과', { KWCAG_VERSION }), lines, table: { caption: t('KWCAG {KWCAG_VERSION} 검사항목별 자동 검사 결과', { KWCAG_VERSION }), headings: [t('번호'), t('원칙'), t('검사항목'), t('결과')], rows: rows.map((r) => [r.id, r.principle, r.title, r.text]) } };
}

function comparisonSection(current, changes) {
  if (!changes?.before || !Array.isArray(changes.rows)) return null;
  const before = changes.before;
  const rows = changes.rows.filter((row) => Object.hasOwn(CHANGE, row.kind)).map((row) => [
    CHANGE[row.kind], row.area === '명암비' ? t('명암비') : { code: rule(row.area) }, location(row.selector),
  ]);
  const scope = [];
  if (before.checks.contrast && current.checks.contrast) scope.push(t('명암비'));
  if (before.checks.axe && current.checks.axe) scope.push(t('접근성 규칙'));
  const summary = scope.length ? t('두 번 모두 완료된 {0} 항목을 같은 위치끼리 대조했습니다.', { 0: scope.join('·') }) : t('양쪽에서 모두 완료된 검사 항목이 없어 대조할 수 없습니다.');
  const section = { title: t('재검사 비교'), lines: [t('{0} 결과와 비교. {summary}', { 0: date(before.scannedAt), summary })], table: null };
  if (rows.length) section.table = { caption: t('이전 검사와 달라진 항목'), headings: [t('변화'), t('검사 항목'), t('위치')], rows };
  else if (scope.length) section.lines.push(t('비교 대상에서 확인할 항목이 없습니다.'));
  return section;
}

// 보고서의 모형. 칸은 글자, { code } , 또는 그 둘의 배열(줄바꿈으로 잇는다)이다
// kept 는 공유 링크를 만들 때 남긴 점수다. 그 뒤에 계산 방식이 바뀌어도 배지와 같은 점수를 보인다
export function reportModel(report, comparison = null, kept = null) {
  const notes = [];
  if (report.coverage === 'initial-document-only') notes.push(t('초기 문서만 검사했습니다. 실제 화면의 렌더링 결과를 확인해야 합니다.'));
  if (report.fetch?.mode === 'rendered') notes.push(t('클라우드 브라우저에서 렌더링된 화면을 검사했습니다.'));
  if (report.fetch?.mode === 'static') notes.push(t('주소에서 받은 초기 HTML을 검사했습니다.'));
  if (report.fetch?.stylesApplied < report.fetch?.stylesFound) notes.push(t('반영한 외부 스타일시트 {0} / {1}개. 누락된 스타일이 글자색과 배경색을 바꿀 수 있습니다.', { 0: number(report.fetch.stylesApplied), 1: number(report.fetch.stylesFound) }));
  if (report.fetch?.imports) notes.push(t('외부 @import {0}건은 측정에서 제외했습니다.', { 0: number(report.fetch.imports) }));
  if (report.fetch?.frames) notes.push(t('프레임 {0}개의 내부 문서는 별도 검사가 필요합니다.', { 0: number(report.fetch.frames) }));
  if (report.fetch?.scripts && report.fetch.mode !== 'rendered') notes.push(t('대상 문서의 스크립트 {0}개는 실행하지 않았습니다.', { 0: number(report.fetch.scripts) }));
  for (const failure of report.errors || []) notes.push(t('{0} 엔진에서 오류가 발생했습니다. 해당 범위는 다시 검사하세요.', { 0: failure.stage === 'axe' ? t('접근성 규칙') : t('명암비') }));
  const counts = countsOf(report);
  const older = Number.isInteger(kept) && kept !== counts.score.score;
  if (older) counts.score = { ...counts.score, score: kept, grade: gradeOf(kept), contrast: null, rules: null };
  const s = counts.score;
  const summary = [];
  if (s.score !== null) {
    summary.push(t('자동 검사 점수 {score}점({0}). 측정한 범위의 통과율이며 접근성 준수 여부를 뜻하지 않습니다.', { score: s.score, 0: GRADE[s.grade] }));
    const parts = [];
    if (s.contrast !== null) parts.push(t('명암비 통과율 {contrast}%', { contrast: s.contrast }));
    if (s.rules !== null) parts.push(t('위반이 없는 규칙의 비율 {rules}%', { rules: s.rules }));
    if (s.undeterminable) parts.push(older ? t('직접 확인 {0}건', { 0: s.undeterminable }) : t('점수에 넣지 않은 직접 확인 {undeterminable}건', { undeterminable: s.undeterminable }));
    if (parts.length) summary.push(parts.join(' · ') + '.');
  } else {
    summary.push(t('검사를 모두 마치지 못했거나 측정한 대상이 없어 점수를 매기지 않았습니다.'));
  }
  return {
    source: targetName(report),
    date: date(report.scannedAt),
    status: Object.hasOwn(STATUS, report.status) ? STATUS[report.status] : t('검사 상태 확인 필요'),
    score: s,
    counts,
    summary,
    notes,
    sections: [contrastSection(report), rulesSection(report), kwcagSection(report), comparisonSection(report, comparison)].filter(Boolean),
    footer: t('이 보고서는 선택한 화면 한 개의 자동 검사 결과입니다. 키보드 조작과 스크린리더 안내는 실제 화면에서 확인하세요.'),
  };
}

const cellHtml = (cell) => Array.isArray(cell) ? cell.map(cellHtml).join('<br>') : cell && typeof cell === 'object' ? '<code>' + escape(cell.code) + '</code>' : escape(cell);

function table({ caption, headings, rows }) {
  return `<table><caption>${escape(caption)}</caption><thead><tr>${headings.map((h) => '<th scope="col">' + escape(h) + '</th>').join('')}</tr></thead><tbody>${rows.map((cells) => '<tr>' + cells.map((cell) => '<td>' + cellHtml(cell) + '</td>').join('') + '</tr>').join('')}</tbody></table>`;
}

export function renderHtmlReport(report, comparison = null) {
  const model = reportModel(report, comparison);
  const source = escape(model.source);
  const section = (s) => '<section><h2>' + escape(s.title) + '</h2>' + s.lines.map((line) => '<p>' + escape(line) + '</p>').join('') + (s.table ? table(s.table) : '') + '</section>';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(t('웹 접근성 검사 보고서'))} · ${source}</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#282723;background:#fff;font:1rem/1.65 system-ui,sans-serif}main{max-width:66rem;margin:0 auto;padding:clamp(1rem,4vw,3rem)}h1{margin:.3rem 0 .8rem;font-size:clamp(1.6rem,4vw,2.6rem);line-height:1.25}h2{font-size:1.32rem;margin:0}section,footer{margin-top:2rem;border-top:1px solid #837c70;padding-top:.8rem}header{border-top:4px solid #244a67;padding-top:.8rem}p{margin:.4rem 0}header,td,code{overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;table-layout:fixed;margin-top:.8rem}caption{text-align:left;font-weight:700}th,td{padding:.55rem .35rem;text-align:left;vertical-align:top;border-bottom:1px solid #ddd8ce}th{background:#f1f0eb}code{white-space:normal;font-size:.92em}ul{padding-inline-start:1.3rem}@media(max-width:36rem){th,td{font-size:.87rem;padding:.4rem .15rem}}@media print{@page{margin:15mm}main{padding:0;max-width:none}h2,caption,thead{break-after:avoid}tr{break-inside:avoid}thead{display:table-header-group}}
</style></head><body><main>
<header><p>A11y Lens</p><h1>${escape(t('웹 접근성 검사 보고서'))}</h1><p><strong>${escape(t('검사한 화면'))}</strong> ${source}</p><p>${escape(model.date)} · ${escape(model.status)}</p>${model.summary.map((line) => '<p>' + escape(line) + '</p>').join('')}</header>
${model.notes.length ? '<section><h2>' + escape(t('측정 범위와 제한')) + '</h2><ul>' + model.notes.map((n) => '<li>' + escape(n) + '</li>').join('') + '</ul></section>' : ''}
${model.sections.map(section).join('')}
<footer><p>${escape(model.footer)}</p></footer>
</main></body></html>`;
}

// 모형을 화면에 그린다. 인쇄용 보고서와 공유 화면이 쓴다. 모든 값은 글자로만 넣는다
export function renderReportInto(host, model) {
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const cellInto = (td, cell) => {
    const parts = Array.isArray(cell) ? cell : [cell];
    parts.forEach((part, index) => {
      if (index) td.append(el('br'));
      td.append(part && typeof part === 'object' ? el('code', part.code) : String(part));
    });
  };
  host.replaceChildren();
  if (model.notes.length) {
    const box = el('section');
    box.append(el('h2', t('측정 범위와 제한')));
    const list = el('ul');
    for (const note of model.notes) list.append(el('li', note));
    box.append(list);
    host.append(box);
  }
  for (const s of model.sections) {
    const box = el('section');
    box.append(el('h2', s.title));
    for (const line of s.lines) box.append(el('p', line));
    if (s.table) {
      const wrap = el('div');
      wrap.className = 'scroll';
      const t = el('table');
      t.className = 'table';
      t.append(el('caption', s.table.caption));
      const head = el('tr');
      for (const h of s.table.headings) {
        const th = el('th', h);
        th.scope = 'col';
        head.append(th);
      }
      const thead = el('thead');
      thead.append(head);
      const body = el('tbody');
      for (const cells of s.table.rows) {
        const tr = el('tr');
        for (const cell of cells) {
          const td = el('td');
          cellInto(td, cell);
          tr.append(td);
        }
        body.append(tr);
      }
      t.append(thead, body);
      wrap.append(t);
      box.append(wrap);
    }
    host.append(box);
  }
}
