'use strict';
// score.test.mjs — 자동 검사 점수. 경계와 "실행하지 못한 쪽을 0 으로 치지 않는다" 를 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { scoreOf, gradeOf, SCORE_GOOD, SCORE_FAIR } from '../dist/index.js';

test('두 쪽의 통과율을 평균하고 내림한다', () => {
  const s = scoreOf({ scanned: 10, fail: 1, undeterminable: 2, rules: { tested: 4, violated: 1 } });
  assert.deepEqual([s.contrast, s.rules, s.score, s.undeterminable], [90, 75, 82, 2]);
});

test('미달이 한 건이라도 남으면 100 이 되지 않는다', () => {
  assert.equal(scoreOf({ scanned: 1000, fail: 1, undeterminable: 0, rules: null }).score, 99);
  assert.equal(scoreOf({ scanned: 1000, fail: 0, undeterminable: 5, rules: null }).score, 100);
});

test('실행하지 못한 쪽은 평균에서 빼고, 둘 다 없으면 점수가 없다', () => {
  assert.equal(scoreOf({ scanned: null, fail: 0, undeterminable: 0, rules: { tested: 10, violated: 5 } }).score, 50);
  assert.equal(scoreOf({ scanned: 0, fail: 0, undeterminable: 0, rules: null }).score, null, '측정할 글자가 없으면 통과가 아니다');
  assert.equal(scoreOf({ scanned: null, fail: 0, undeterminable: 0, rules: null }).grade, 'none');
});

test('등급의 경계 바로 위와 아래', () => {
  assert.equal(gradeOf(SCORE_GOOD), 'good');
  assert.equal(gradeOf(SCORE_GOOD - 1), 'fair');
  assert.equal(gradeOf(SCORE_FAIR), 'fair');
  assert.equal(gradeOf(SCORE_FAIR - 1), 'poor');
});
