'use strict';
import assert from 'node:assert/strict';
import test from 'node:test';
import { collectOutline } from '../../frontend-vanilla-js/try/document-outline.js';
import { portable } from '../../frontend-vanilla-js/lib/i18n.js';

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});
test.after(() => browser.close());

async function examine(html) {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    const { sections } = await page.evaluate((code) => {
      const inspect = new Function('return (' + code + ')')();
      const result = inspect(document);
      for (const group of result.sections) for (const { selector } of group.items) {
        if (document.querySelectorAll(selector).length !== 1) throw new Error('요소를 특정하지 못했습니다. ' + selector);
      }
      return result;
    }, portable(collectOutline));
    return sections;
  } finally {
    await page.close();
  }
}

test('제목 순서·수준과 랜드마크에서 숨겨진 영역과 중첩 머리말을 제외한다', async () => {
  const [headings, landmarks] = await examine(`<header>소식</header><nav aria-label="주요 메뉴"></nav>
    <main><article><header><h1 id="news:1">소식</h1></header><p role="heading" aria-level="3" aria-labelledby="other"></p></article>
    <span id="other" hidden>날씨</span><section aria-label="지난 뉴스"></section>
    <section></section><form aria-label="구독"></form><form></form>
    <div aria-hidden="true"><h2>숨긴 제목</h2><nav></nav></div><div style="display:none"><h2>숨김</h2></div>
    <details><summary>참고</summary><h2>닫힘</h2></details>
    <div role="heading">수준 없음</div><h3 role="presentation">표현용</h3></main><footer>정보</footer>`);
  assert.deepEqual(headings.items.map((item) => [item.label, item.detail]), [
    ['소식', '1단계 · H1'], ['날씨', '3단계 · role="heading"'], ['수준 없음', '수준 미지정 · role="heading"'],
  ]);
  assert.deepEqual(landmarks.items.map((item) => item.label), ['페이지 머리말', '주요 메뉴', '본문', '지난 뉴스', '구독', '페이지 바닥글']);
});

test('이미지의 alt 누락·빈 값·ARIA 이름을 구분하고 원본 요소를 가리킨다', async () => {
  const [, , images] = await examine(`<main><p id="region">기상</p>
    <img id="dup" width="24" height="24"><img id="dup" width="24" height="24" alt="">
    <img alt="사진" aria-label="위성 사진" width="24" height="24"><span role="img" aria-labelledby="region"></span>
    <img alt="  " title="지도" width="24" height="24"><img alt="숨김" hidden></main>`);
  assert.equal(images.total, 5);
  assert.deepEqual(images.items.map((item) => [item.label, item.detail]), [
    ['이름 없는 이미지', 'alt 없음'], ['이름 없는 이미지', '빈 alt'],
    ['위성 사진', 'alt 있음 · aria-label 이름 · alt 문구 ‘사진’'], ['기상', 'role="img" · aria-labelledby 이름'],
    ['지도', '공백 alt · title 이름'],
  ]);
  assert.notEqual(images.items[0].selector, images.items[1].selector);
});

test('빈 화면과 긴 목록은 섹션별 전체 건수와 실제 보낼 건수를 구분한다', async () => {
  const empty = await examine('<html><body><div id="root"></div></body></html>');
  assert.deepEqual(empty.map(({ total, items }) => [total, items.length]), [[0, 0], [0, 0], [0, 0]]);
  const [headings, , images] = await examine('<main>' + '<h2>분류</h2><img alt="지도" width="16" height="16">'.repeat(85) + '</main>');
  for (const group of [headings, images]) {
    assert.equal(group.total, 85);
    assert.equal(group.items.length, 80);
    assert.equal(group.total - group.items.length, 5);
  }
});
