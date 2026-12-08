'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { collectFocusOrder } from '../../frontend-vanilla-js/try/focus-order.js';
import { portable } from '../../frontend-vanilla-js/lib/i18n.js';

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
test.after(() => browser.close());

async function inspect(page) {
  const doc = await page.evaluateHandle(() => document);
  try {
    return await page.evaluate(([source, target]) => new Function('return ' + source)()(target), [portable(collectFocusOrder), doc]);
  } finally {
    await doc.dispose();
  }
}

test('예상 순서를 실제 순방향 Tab 이동과 대조하고 입력한 값은 목록에 싣지 않는다', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<!doctype html><html lang="ko"><head><title>예약</title></head><body>
      <a id="home" href="/">홈</a><a>주소 없는 링크</a>
      <label>이름<input id="name" value="PRIVATE_NAME"></label>
      <button id="later" tabindex="2">나중</button><button id="first" tabindex="1" aria-labelledby="prefix text">내부</button>
      <span id="prefix" hidden>지금</span><span id="text">확인</span>
      <fieldset disabled><legend><button id="legend">도움말</button></legend><button>비활성</button></fieldset>
      <div inert><button>제외</button></div><button hidden>숨김</button><div style="display: none"><button>숨김</button></div>
      <button style="visibility:hidden">숨김</button><button tabindex="-1">직접 초점</button>
      <details><summary id="summary">교통편</summary><button>펼치기 전</button></details>
      <label><input type="radio" name="route">도보</label><label><input id="bus" type="radio" name="route" checked>버스</label>
      <div id="edit" contenteditable aria-label="메모">PRIVATE_MEMO</div>
      <button id="unavailable" aria-disabled="true">결제</button><button id="silent" aria-hidden="true">숨은 버튼</button>
    </body></html>`);
    const report = await inspect(page);
    const ids = ['first', 'later', 'home', 'name', 'legend', 'summary', 'bus', 'edit', 'unavailable', 'silent'];
    assert.equal(report.total, ids.length);
    assert.equal(report.title, '예상 Tab 순서');
    assert.deepEqual(report.items.map((stop) => stop.selector), ids.map((id) => '#' + id));
    assert.deepEqual(report.items.map((stop) => stop.label), ['지금 확인', '나중', '홈', '이름', '도움말', '교통편', '버스', '메모', '결제', '숨은 버튼']);
    assert.match(report.items.at(-1).detail, /보조기기에서 숨김/);
    assert.match(report.items.at(-2).detail, /사용 불가/);
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
    for (const id of ids) {
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.id), id);
    }
  } finally {
    await page.close();
  }
});

test('라디오는 폼별로 구분하고 80개를 넘으면 전체 수와 표시 수를 구분한다', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<form><input type="radio" name="size" aria-label="소"><input type="radio" name="size"></form>
    <form><input type="radio" name="size"><input type="radio" name="size" checked aria-label="대"></form>
    <details open><summary>상세</summary><details><summary>열기</summary><button>닫힌 내부</button></details></details>
    <a href="/"><img alt="안내"></a><button id="double">같은 id 첫 번째</button><button id="double">같은 id 두 번째</button>`);
    await page.evaluate(() => {
      for (let i = 0; i < 100; i++) document.body.appendChild(document.createElement('button')).textContent = '항목 ' + i;
    });
    const report = await inspect(page);
    assert.equal(report.total, 107);
    assert.equal(report.items.length, 80);
    assert.deepEqual(report.items.slice(0, 7).map((stop) => stop.label), ['소', '대', '상세', '열기', '안내', '같은 id 첫 번째', '같은 id 두 번째']);
    const unique = await page.evaluate((items) => items.every(({ selector }) => document.querySelectorAll(selector).length === 1), report.items);
    assert.equal(unique, true);
    await page.setContent('<input id="later" type="radio" name="route" tabindex="2"><input id="first" type="radio" name="route" tabindex="1"><input type="radio" name="route">');
    assert.deepEqual((await inspect(page)).items.map((stop) => stop.selector), ['#first']);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'first');
  } finally {
    await page.close();
  }
});

test('편집할 수 있는 내용을 레이블로 참조해도 폼 입력값은 보고서에 포함하지 않는다', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<textarea id="value">PRIVATE_INITIAL</textarea><div contenteditable id="memo">PRIVATE_MEMO</div>
      <button aria-labelledby="value">확인</button><button aria-labelledby="memo">완료</button>
      <div id="caption">제출 <span role="textbox">PRIVATE_INLINE</span></div><button aria-labelledby="caption"></button>`);
    await page.fill('textarea', 'PRIVATE_CURRENT');
    const report = await inspect(page);
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
    assert.deepEqual(report.items.slice(-3).map((stop) => stop.label), ['확인', '완료', '제출']);
  } finally {
    await page.close();
  }
});
