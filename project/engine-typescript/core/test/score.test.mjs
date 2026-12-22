'use strict';
// score.test.mjs — 자동 검사 점수. 경계와 "실행하지 못한 쪽을 0 으로 치지 않는다" 를 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { scoreOf } from '../dist/index.js';

test('두 쪽의 통과율을 평균하고 내림한다', () => {
  const s = scoreOf({ scanned: 10, fail: 1, undeterminable: 0, rules: { tested: 4, violated: 1 } });
  assert.deepEqual([s.contrast, s.rules, s.score, s.undeterminable], [90, 75, 82, 0]);
});

test('판단 불가는 통과로도 미달로도 세지 않는다', () => {
  // 글자 10개 중 5개를 판정하지 못했으면 남은 5개로만 잰다. 분모에 남기면 통과율이 90% 로 부풀려진다
  const s = scoreOf({ scanned: 10, fail: 1, undeterminable: 5, review: 3, rules: { tested: 6, violated: 1, undecided: 2 } });
  assert.deepEqual([s.contrast, s.rules, s.score, s.undeterminable], [80, 75, 77, 8]);
  assert.equal(scoreOf({ scanned: 4, fail: 0, undeterminable: 4, rules: null }).score, null, '판정한 글자가 없으면 만점이 아니라 점수 없음이다');
});

test('실행하지 못한 쪽은 평균에서 빼고, 둘 다 없으면 점수가 없다', () => {
  assert.equal(scoreOf({ scanned: null, fail: 0, undeterminable: 0, rules: { tested: 10, violated: 5 } }).score, 50);
  assert.equal(scoreOf({ scanned: 0, fail: 0, undeterminable: 0, rules: null }).score, null, '측정할 글자가 없으면 통과가 아니다');
  assert.equal(scoreOf({ scanned: null, fail: 0, undeterminable: 0, rules: null }).grade, 'none');
});

