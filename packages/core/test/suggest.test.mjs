'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// suggest.test.mjs — 추천색. 제안한 색이 다시 미달이면 요청서가 거짓말이 되므로 기준선 양쪽에 못을 박는다.
// 손계산 값은 fixtures/contrast.html 의 pass(#767676 → 4.54) · fail(#777777 → 4.48) 짝과 같다.
// ─────────────────────────────────────────────────────────────────────────────

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { suggestColor, suggestBacking, contrastRatio, recheck } from '../dist/index.js';

test('흰 바탕 #949494 는 기준선 바로 위 #767676 을 제안한다', () => {
  const s = suggestColor('rgb(148, 148, 148)', 'rgb(255, 255, 255)', 4.5);
  assert.equal(s?.hex, '#767676');
  assert.equal(s?.ratio, 4.54);
  assert.equal(s?.unchanged, false);
  // 한 단계 밝은 #777777 은 4.48 로 미달이다 — 더 가까운 색을 놓치지 않았는지 보는 짝
  assert.ok(contrastRatio('#777777', '#ffffff') < 4.5);
});

test('큰 글씨는 3.0 기준으로 더 가까운 색을 고른다', () => {
  const s = suggestColor('#aaaaaa', '#ffffff', 3.0);
  assert.ok(s && contrastRatio(s.hex, '#ffffff') >= 3.0, '제안한 색은 기준을 넘는다');
  // 원래 색 쪽으로 한 단계 되돌리면 기준 아래다
  const back = '#' + (parseInt(s.hex.slice(1, 3), 16) + 1).toString(16).repeat(3);
  assert.ok(contrastRatio(back, '#ffffff') < 3.0, `${back} 는 미달이어야 한다`);
});

test('이미 넘는 색은 그대로 돌려준다', () => {
  const s = suggestColor('#767676', '#fff', 4.5);
  assert.deepEqual(s, { hex: '#767676', ratio: 4.54, unchanged: true });
});

test('반올림하면 넘어 보이는 값도 미달로 본다', () => {
  // #777777 은 4.478… 로 소수 첫째 자리 반올림 시 4.5 가 되지만 통과가 아니다
  const s = suggestColor('#777777', '#ffffff', 4.5);
  assert.equal(s?.unchanged, false);
  assert.equal(s?.hex, '#767676');
});

test('바탕을 바꾸지 않고는 넘을 수 없으면 null', () => {
  // #777777 바탕: 검정 4.68 · 흰색 4.48. 7.0 은 어느 글자색으로도 넘지 못한다
  assert.equal(suggestColor('#000000', '#777777', 7.0), null);
});

test('단색 받침은 글자와 대비가 큰 쪽을 고른다', () => {
  assert.equal(suggestBacking('rgb(255, 255, 255)', 4.5)?.hex, '#000000');
  assert.equal(suggestBacking('#111111', 4.5)?.hex, '#FFFFFF');
  // 중간 회색 글자는 어느 받침으로도 7.0 을 못 넘는다 — 글자색부터 바꿔야 한다
  assert.equal(suggestBacking('#777777', 7.0), null);
});

test('읽을 수 없는 색은 제안하지 않는다', () => {
  assert.equal(suggestColor('currentColor', '#fff', 4.5), null);
  assert.equal(contrastRatio('#fff', 'linear-gradient(#000,#fff)'), null);
});

test('결과에서 빠진 자리를 고쳐짐과 요소 재확인으로 가른다', () => {
  const doc = new Set(['#a']);
  const r = recheck([{ selector: '#a' }, { selector: '#gone' }], (s) => doc.has(s));
  assert.deepEqual(r.fixed.map((f) => f.selector), ['#a']);
  assert.deepEqual(r.missing.map((f) => f.selector), ['#gone']);
});
