'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { recentWork, currentWork, rememberWork } from '../../../frontend-vanilla-js/lib/work.js';
import { clear, clearWork, count } from '../../../frontend-vanilla-js/lib/store.js';

const storage = () => {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)), removeItem: (key) => items.delete(key), items };
};
const setup = () => {
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
};
const report = (source = 'https://example.com/work?token=private') => ({
  tool: 'a11y-lens', source, scannedAt: '2026-11-23T07:00:00.000Z', status: 'complete',
  options: { contrast: { minNormal: 4.5, minLarge: 3, allowedColors: [] } },
  scope: { contrast: true, axe: true }, checks: { contrast: true, axe: true }, errors: [], scanned: 3,
  findings: [{ verdict: 'fail', text: '고객 문구', selector: '.customer-secret' }],
  axe: { issues: [{ verdict: 'fail', selector: '#private-button' }], review: [{ verdict: 'undeterminable' }] },
});
const remember = (id, extra = {}) => rememberWork({ id, key: 'url:example.com/work', kind: 'url', report: report(), before: null, probe: [], ...extra });

test('최근 작업에는 이름과 수치만, 주소의 질의 문자열과 고객사 근거는 남기지 않는다', () => {
  setup();
  assert.deepEqual(remember('a', { html: '<p>원본 전체</p>', styles: ['비공개 스타일'] }), { saved: true, resumed: true });
  const saved = localStorage.getItem('a11y-lens:recent.v1');
  for (const text of ['private', 'token', '고객 문구', '.customer-secret', '#private-button', '원본 전체', '비공개 스타일']) assert.equal(saved.includes(text), false, text);
  const [row] = recentWork();
  assert.equal(row.name, 'example.com/work');
  assert.deepEqual([row.fail, row.issues, row.review], [1, 1, 1]);
});

test('마지막 결과는 같은 탭에서 이어 보되 원본 HTML과 CSS를 남기지 않는다', () => {
  setup();
  remember('last', { html: '원본 HTML', styles: ['원본 CSS'] });
  const work = currentWork();
  assert.equal(work.id, 'last');
  assert.equal(work.report.findings[0].selector, '.customer-secret');
  const saved = sessionStorage.getItem('a11y-lens:work.v1');
  assert.equal(saved.includes('원본 HTML'), false);
  assert.equal(saved.includes('원본 CSS'), false);
  globalThis.sessionStorage = storage();
  assert.equal(currentWork(), null, '다른 탭에는 상세 결과가 없다');
  assert.equal(recentWork().length, 1, '다른 탭에도 브라우저 요약은 남는다');
});

test('최근 요약은 12개까지만 남기고 같은 검사 화면을 다시 열어도 중복되지 않는다', () => {
  setup();
  for (let i = 0; i < 14; i++) remember(String(i));
  assert.equal(recentWork().length, 12);
  assert.equal(recentWork()[0].id, '13');
  assert.equal(recentWork().some((row) => row.id === '0'), false);
  remember('13', { report: { ...report(), findings: [] } });
  assert.equal(recentWork().length, 12);
  assert.equal(recentWork()[0].fail, 0);
});

test('실행하지 못한 검사와 스타일 미반영은 요약에서도 별도로 남긴다', () => {
  setup();
  remember('failed', { report: { ...report(), status: 'failed', findings: [], axe: null, checks: { contrast: false, axe: false }, errors: [{ stage: 'contrast', message: '응답 시간 초과' }], fetch: { stylesFound: 2, stylesApplied: 0 } } });
  const [row] = recentWork();
  assert.equal(row.checkedContrast, false);
  assert.equal(row.checkedAxe, false);
  assert.equal(row.stylesMissing, 2);
  assert.equal(row.status, 'failed');
});

test('손상된 저장값은 결과를 꾸며 내지 않고 빈 기록으로 처리한다', () => {
  setup();
  localStorage.setItem('a11y-lens:recent.v1', '{bad json');
  assert.deepEqual(recentWork(), []);
  localStorage.setItem('a11y-lens:recent.v1', JSON.stringify([{ id: 'x', name: 'x', at: '잘못된 시각', kind: 'url', fail: -1, issues: 0, review: 0 }]));
  assert.deepEqual(recentWork(), []);
  sessionStorage.setItem('a11y-lens:work.v1', JSON.stringify({ id: 'x', key: 'x', kind: 'html', report: {} }));
  assert.equal(currentWork(), null);
});

test('저장 공간이 막혀도 기록 실패를 돌려주고 검사 결과를 버리지 않는다', () => {
  setup();
  const blocked = { getItem: () => { throw new Error('차단'); }, setItem: () => { throw new Error('용량 초과'); } };
  globalThis.localStorage = blocked;
  globalThis.sessionStorage = blocked;
  assert.deepEqual(remember('blocked'), { saved: false, resumed: false });
  assert.deepEqual(recentWork(), []);
  assert.equal(currentWork(), null);
});

test('요약만 지울 때 점검표와 다른 서비스의 자료는 지우지 않는다', () => {
  setup();
  remember('a');
  localStorage.setItem('a11y-lens:checklist.v1', '{}');
  localStorage.setItem('another-site:data', 'keep');
  sessionStorage.setItem('another-site:session', 'keep');
  assert.equal(clearWork(), true);
  assert.deepEqual(recentWork(), []);
  assert.equal(currentWork(), null);
  assert.equal(localStorage.getItem('a11y-lens:checklist.v1'), '{}');
  assert.equal(localStorage.getItem('another-site:data'), 'keep');
  assert.equal(sessionStorage.getItem('another-site:session'), 'keep');
});

test('안내에서 전체 기록을 지우면 새 작업 기록과 움직임 설정도 지워진다', () => {
  setup();
  remember('a');
  localStorage.setItem('a11y-lens:motion.v1', '"off"');
  assert.equal(count(), 3);
  assert.equal(clear(), true);
  assert.equal(count(), 0);
  assert.deepEqual(recentWork(), []);
  assert.equal(currentWork(), null);
});
