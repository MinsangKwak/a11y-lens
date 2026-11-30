'use strict';
// fixes.test.mjs — 규칙 위반의 수정 전후 예시. 읽지 못한 조각에 지어낸 코드를 붙이지 않는지 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { AXE_RULES, FIX_RULES, fixExample } from '../dist/index.js';

test('예시를 준비한 규칙은 모두 켠 규칙이다', () => {
  const ids = new Set(AXE_RULES.map((r) => r.id));
  for (const rule of FIX_RULES) assert.ok(ids.has(rule), rule);
  assert.equal(fixExample('th-has-data-cells', '<th>이름</th>'), null);
});

test('속성을 넣되 원래 있던 속성은 그대로 둔다', () => {
  const fix = fixExample('image-alt', '<img src="a.png" width="120">');
  assert.equal(fix.before, '<img src="a.png" width="120">');
  assert.equal(fix.after, '<img src="a.png" width="120" alt="이미지가 전하는 내용">');
  assert.equal(fixExample('html-has-lang', '<html>').after, '<html lang="ko">');
  assert.equal(fixExample('html-lang-valid', '<html lang="korean" class="a">').after, '<html class="a" lang="ko">');
  assert.equal(fixExample('meta-viewport', '<meta name="viewport" content="width=device-width, user-scalable=no">').after, '<meta name="viewport" content="width=device-width, initial-scale=1">');
});

test('빈 버튼에는 글자를, 내용이 있는 버튼에는 이름 속성을 넣는다', () => {
  assert.equal(fixExample('button-name', '<button></button>').after, '<button>버튼이 하는 일</button>');
  assert.equal(fixExample('button-name', '<button class="x"><svg></svg></button>').after, '<button class="x" aria-label="버튼이 하는 일"><svg></svg></button>');
});

test('입력 칸은 id 를 살려 이름표와 잇는다', () => {
  assert.equal(fixExample('label', '<input type="text" id="name">').after, '<label for="name">항목 이름</label>\n<input type="text" id="name">');
  assert.equal(fixExample('label', '<input type="text">').after, '<label for="field-id">항목 이름</label>\n<input type="text" id="field-id">');
});

test('잘렸거나 태그로 시작하지 않는 조각은 설명만 돌려준다', () => {
  for (const html of ['<img src="a.png" alt', '글자만', '', '<img src="a"b">']) {
    const fix = fixExample('image-alt', html);
    assert.ok(fix.note);
    assert.equal(fix.after, undefined, html);
  }
});
