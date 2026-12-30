'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { renderHtmlReport } from '../../dist/site/try/report-export.js';

const report = {
  source: '테스트 화면', scannedAt: '2026-11-24T01:00:00.000Z',
  scope: { contrast: true, axe: true }, checks: { contrast: true, axe: true },
  status: 'complete', errors: [], options: { contrast: { minNormal: 4.5, minLarge: 3 } },
  findings: [{ verdict: 'fail', selector: '#start > span', text: '개인 문구', fg: 'rgb(153, 153, 153)', bg: '#ffffff', required: 4.5, ratio: 2.85 }],
  scanned: 2,
  axe: {
    rules: { tested: 60, passed: 17, violated: 1 },
    issues: [{ rule: 'label', verdict: 'fail', impact: 'serious', selector: 'input[value="입력한-값"]', html: '<input value="원본">', reason: '원본 입력: 예시' }],
    review: [{ rule: 'image-alt', verdict: 'undeterminable', impact: 'minor', selector: 'img:nth-of-type(1)' }],
  },
};

test('HTML 보고서는 측정 기준과 판단 근거, 대조 결과를 독립 문서에 담는다', () => {
  const current = { ...report, fetch: { url: 'https://id:pass@example.org/test?q=비밀#토큰', mode: 'rendered', stylesFound: 2, stylesApplied: 1 } };
  const comparison = { before: report, after: current, rows: [{ kind: 'remaining', area: '명암비', selector: '#start' }, { kind: 'missing', area: 'label', selector: 'input' }] };
  const file = renderHtmlReport(current, comparison);
  for (const t of ['<html lang="ko">', 'Content-Security-Policy', '@media print', '<caption>', 'scope="col"', 'example.org/test', '2.85 : 1', '4.5 : 1', '렌더링된 화면', '1 / 2개', '직접 확인', '요소 위치 확인 필요', '추가 수정', '입력란에 레이블', 'input[속성]']) assert.ok(file.includes(t), t);
  assert.doesNotMatch(file, /id:pass|비밀|토큰|원본 입력|<input|입력한-값|개인 문구|<script|<link\b|\bsrc=/i);
});

test('측정 실패·미선택·빈 화면의 수치를 통과로 표시하지 않는다', () => {
  const partial = { ...report, status: 'partial', coverage: 'initial-document-only', findings: [], scanned: 0, axe: null, checks: { contrast: true, axe: false }, errors: [{ stage: 'axe', message: '<script>내부 오류</script>' }] };
  const file = renderHtmlReport(partial);
  for (const text of ['일부 검사 실패', '초기 문서만 검사', '측정할 텍스트 요소', '접근성 규칙 검사를 완료하지 못했']) assert.ok(file.includes(text), text);
  assert.doesNotMatch(file, /모두 설정한 명암비 기준|내부 오류|규칙 위반이나 추가 확인 항목을 찾지/);
  const unselected = renderHtmlReport({ ...partial, scope: { contrast: false, axe: true } });
  assert.doesNotMatch(unselected, /<h2>명암비<\/h2>/);
});

test('화면 이름은 문자로 처리하고 규칙의 원본 코드와 입력값은 내보내지 않는다', () => {
  const example = { ...report, source: '<b>화면 & 결과</b>', axe: { ...report.axe, review: [], issues: [{ rule: 'not-a-rule', what: '사용자 입력값', helpUrl: 'https://example.org/?secret', html: '<img src="x">', selector: 'a[href="https://example.org/?secret"]' }] } };
  const file = renderHtmlReport(example);
  assert.ok(file.includes('&lt;b&gt;화면 &amp; 결과&lt;/b&gt;'));
  assert.doesNotMatch(file, /사용자 입력값|https:\/\/example.org|\?secret|<img\b/i);
});
