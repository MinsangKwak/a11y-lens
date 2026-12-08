'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { collectSmallTargets } from '../../frontend-vanilla-js/try/target-review.js';
import { portable } from '../../frontend-vanilla-js/lib/i18n.js';

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
test.after(() => browser.close());

async function inspect(page) {
  const doc = await page.evaluateHandle(() => document);
  try {
    return await page.evaluate(([source, target]) => new Function('return ' + source)()(target), [portable(collectSmallTargets), doc]);
  } finally {
    await doc.dispose();
  }
}

test('양쪽 치수를 CSS 픽셀로 재고 24px 경곗값과 보이지 않는 조작 대상을 구분한다', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<style>button, [role=switch] { display:block; padding:0; border:0; box-sizing:border-box; width:24px; height:24px } [hidden] { display:none }</style>
      <button>기준 크기</button><button style="width:23.984375px" onclick="this.disabled=true">좁음</button>
      <span role="switch" aria-label="알림" style="height:23.5px"></span><button disabled style="width:12px">비활성</button>
      <div inert><button style="width:8px">제외</button></div><button hidden style="width:8px">숨김</button>
      <button style="width:8px;pointer-events:none">제외</button><span role="main">본문</span>
      <details><summary style="display:block;height:24px">펼치기</summary><button style="width:8px">접힌 조작</button></details>
      <div style="content-visibility:hidden"><button style="width:8px">감춰진 조작</button></div>`);
    const report = await inspect(page);
    assert.equal(report.title, '작은 조작 대상 후보');
    assert.equal(report.total, 2);
    assert.deepEqual(report.items.map((row) => row.label), ['좁음', '알림']);
    assert.match(report.items[0].detail, /23\.984 × 24 CSS px/);
    assert.match(report.items[1].detail, /24 × 23\.5 CSS px/);
    assert.match(report.items[0].detail, /예외를 직접 확인/);
    assert.equal(await page.locator(report.items[0].selector).isEnabled(), true);
  } finally {
    await page.close();
  }
});

test('여러 줄 링크의 가장 큰 조각을 표시하고 입력값은 이름으로 사용하지 않는다', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<style>p {width:50px;font:12px/14px sans-serif} input {box-sizing:border-box;width:20px;height:20px} button {padding:0;border:0;width:20px;height:20px}</style>
      <p><a href="/">여러 줄에 걸쳐 표시되는 긴 안내 링크</a></p>
      <label>이름<input value="PRIVATE_NAME"></label><textarea id="secret" hidden>PRIVATE_TEXT</textarea>
      <div contenteditable="true" id="memo" hidden>PRIVATE_MEMO</div><button aria-labelledby="secret memo">저장</button>`);
    const report = await inspect(page);
    assert.equal(report.total, 3);
    assert.match(report.items[0].detail, /여러 줄의 전체 경계 · 가장 큰 조각/);
    assert.match(report.items[0].detail, /문장 속 링크/);
    assert.equal(report.items[1].label, '이름');
    assert.equal(report.items[2].label, '저장');
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
  } finally {
    await page.close();
  }
});

test('후보 100개의 전체 수를 유지하고 앞의 80개 선택자를 제공한다', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent('<style>button { width:18px; height:24px; padding:0; border:0 }</style>' + '<button>작은 버튼</button>'.repeat(100));
    const report = await inspect(page);
    assert.equal(report.total, 100);
    assert.equal(report.items.length, 80);
    assert.equal(await page.evaluate((items) => items.every(({ selector }) => document.querySelectorAll(selector).length === 1), report.items), true);
  } finally {
    await page.close();
  }
});
