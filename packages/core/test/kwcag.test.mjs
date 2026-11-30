'use strict';
// kwcag.test.mjs — KWCAG 2.2 대응표. 규칙을 빠뜨리거나 두 번 세지 않는지, 실행하지 않은 검사를 통과로 적지 않는지 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { AXE_RULES, KWCAG_ITEMS, KWCAG_OUTSIDE, kwcagReport } from '../dist/index.js';

const issue = (rule, verdict = 'fail') => ({ rule, verdict });
const base = { scope: { contrast: true, axe: true }, checks: { contrast: true, axe: true }, findings: [], axe: { issues: [], review: [] } };
const row = (report, id) => report.rows.find((r) => r.item.id === id);

test('검사항목은 33개이고 번호가 겹치지 않는다', () => {
  assert.equal(KWCAG_ITEMS.length, 33);
  assert.equal(new Set(KWCAG_ITEMS.map((i) => i.id)).size, 33);
});

test('켠 규칙은 모두 한 번씩만 대응한다', () => {
  const mapped = [...KWCAG_ITEMS.flatMap((i) => i.rules), ...KWCAG_OUTSIDE];
  assert.equal(new Set(mapped).size, mapped.length, '같은 규칙을 두 항목에 두면 건수가 두 번 세어진다');
  assert.deepEqual([...mapped].sort(), AXE_RULES.map((r) => r.id).sort());
});

test('자동 검사가 닿지 않는 항목은 걸린 자리가 없어도 사람이 확인으로 남는다', () => {
  const report = kwcagReport(base);
  assert.equal(row(report, '5.4.1').state, 'manual');
  assert.equal(row(report, '5.1.1').state, 'clear');
  assert.equal(row(report, '5.4.3').state, 'clear');
  assert.equal(report.summary.manual, KWCAG_ITEMS.filter((i) => i.auto === 'none').length);
});

test('위반은 그 항목에, 판단 불가는 따로 센다', () => {
  const report = kwcagReport({ ...base, findings: [{ verdict: 'fail' }, { verdict: 'undeterminable' }, { verdict: 'allowed' }],
    axe: { issues: [issue('image-alt'), issue('area-alt'), issue('label', 'allowed'), issue('meta-viewport')], review: [issue('aria-hidden-focus', 'undeterminable')] } });
  assert.deepEqual([row(report, '5.1.1').state, row(report, '5.1.1').fail], ['fail', 2]);
  assert.deepEqual([row(report, '5.4.3').fail, row(report, '5.4.3').review], [1, 1]);
  assert.equal(row(report, '7.3.2').state, 'clear', '합의된 예외는 미달로 세지 않는다');
  assert.deepEqual([row(report, '6.1.2').state, row(report, '6.1.2').review], ['review', 1]);
  assert.equal(report.outside, 1);
});

test('고르지 않았거나 실패한 검사는 통과가 아니라 미실행이다', () => {
  const noAxe = kwcagReport({ ...base, checks: { contrast: true, axe: false }, axe: null });
  assert.equal(row(noAxe, '5.1.1').state, 'not-run');
  assert.equal(row(noAxe, '5.4.3').state, 'clear');
  const noContrast = kwcagReport({ ...base, scope: { contrast: false, axe: true } });
  assert.equal(row(noContrast, '5.4.3').state, 'not-run');
});
