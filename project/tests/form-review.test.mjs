'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { collectForms } from '../../frontend-vanilla-js/try/form-review.js';
import { portable } from '../../frontend-vanilla-js/lib/i18n.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
test.after(() => browser.close());

const review = (page) => page.evaluate((source) => {
  const collect = new Function('return (' + source + ')')();
  return collect(document);
}, portable(collectForms));

test('폼 검토는 연결된 이름과 설명, 필수·오류 표시를 찾고 입력 내용은 읽지 않는다', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<!doctype html><html lang="ko"><body>
      <label for="PRIVATE_ID">계정 이름</label><span id="name">회원</span><span id="second">이름</span>
      <span id="hint">두 글자 이상 <textarea>PRIVATE_DEFAULT</textarea></span>
      <input id="PRIVATE_ID" aria-label="무시된 이름" aria-labelledby="name second missing" aria-describedby="hint" required aria-invalid="true" value="PRIVATE_ACCOUNT">
      <label>비밀번호 <input type="password" value="PRIVATE_PASSWORD"></label>
      <textarea aria-label="문의 내용">PRIVATE_TEXT</textarea>
      <select title="문의 유형"><option selected>PRIVATE_OPTION</option></select>
      <input placeholder="PRIVATE_PLACEHOLDER"><input><input type="submit" value="PRIVATE_BUTTON">
      <div role="textbox" contenteditable="true" aria-label="요청 사항" aria-describedby="private-description" aria-invalid="spelling">PRIVATE_EDIT</div>
      <div id="private-description" contenteditable>PRIVATE_EDIT_DESCRIPTION</div>
      <button><img alt="닫기"><span contenteditable>PRIVATE_NESTED</span></button>
      <details><summary>접힌 영역</summary><input aria-label="숨은 필드"><details open><summary>안쪽</summary><input aria-label="안쪽 필드"></details></details>
      <div hidden><input aria-label="숨음"></div><input type="hidden" value="PRIVATE_HIDDEN">
    </body></html>`);
    await page.evaluate(() => {
      document.querySelector('input[type=password]').value = 'PRIVATE_TYPED';
      for (const field of document.querySelectorAll('input,textarea,select,option')) {
        Object.defineProperty(field, 'value', { get() { throw new Error('입력값 접근'); } });
      }
    });
    const { items, total } = await review(page);
    assert.equal(total, 10);
    assert.doesNotMatch(JSON.stringify(items), /PRIVATE_/);
    const named = items.find((entry) => entry.label === '회원 이름');
    assert.match(named.detail, /aria-labelledby/);
    assert.match(named.detail, /연결된 label 있음/);
    assert.match(named.detail, /aria-labelledby 연결 누락/);
    assert.match(named.detail, /설명 · 두 글자 이상/);
    assert.match(named.detail, /필수/);
    assert.match(named.detail, /aria-invalid 오류 표시/);
    assert.match(items.find((entry) => entry.label === '비밀번호').detail, /연결된 label/);
    assert.match(items.find((entry) => entry.label === '문의 내용').detail, /aria-label/);
    assert.match(items.find((entry) => entry.label === '문의 유형').detail, /title/);
    assert.ok(items.some((entry) => entry.label === 'placeholder에만 의존'));
    assert.ok(items.some((entry) => entry.label === '이름 없음'));
    assert.match(items.find((entry) => entry.label === '입력 버튼').detail, /value 문구는 수집하지 않음/);
    assert.match(items.find((entry) => entry.label === '요청 사항').detail, /설명 확인 필요.*spelling/);
    assert.match(items.find((entry) => entry.label === '닫기').detail, /버튼 문구/);
    for (const entry of items) assert.equal(await page.locator(entry.selector).count(), 1);
  } finally {
    await page.close();
  }
});

test('큰 폼은 총 항목 수를 유지하고 표시할 자료만 DOM 순서의 80개로 제한한다', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent('<form>' + Array.from({ length: 105 }, (_, i) => '<input aria-label="항목 ' + i + '">').join('') + '</form>');
    const section = await review(page);
    assert.equal(section.title, '폼 입력 항목');
    assert.equal(section.total, 105);
    assert.equal(section.items.length, 80);
    assert.equal(section.items[79].label, '항목 79');
  } finally {
    await page.close();
  }
});
