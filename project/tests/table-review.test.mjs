'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { collectTables } from '../../frontend-vanilla-js/try/table-review.js';
import { portable } from '../../frontend-vanilla-js/lib/i18n.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
test.after(() => browser.close());

const review = async (html) => {
  const page = await browser.newPage();
  try {
    await page.setContent('<!doctype html><html lang="ko"><body>' + html + '</body></html>');
    return await page.evaluate((source) => {
      const examine = new Function('return (' + source + ')')();
      for (const field of document.querySelectorAll('input,select,textarea,option')) {
        Object.defineProperty(field, 'value', { get() { throw new Error('입력값 접근'); } });
      }
      const result = examine(document);
      if (result.items.some((item) => document.querySelectorAll(item.selector).length !== 1)) throw new Error('선택자 불일치');
      return result;
    }, portable(collectTables));
  } finally {
    await page.close();
  }
};

test('표가 없는 문서는 빈 검토 자료를 반환한다', async () => {
  assert.deepEqual(await review('<p>본문</p><table hidden><caption>숨긴 표</caption></table><details><summary>부록</summary><details open><summary>통계</summary><table><tr><td>접힌 표</td></tr></table></details></details>'), { title: '데이터 표 구조', total: 0, items: [] });
});

test('중첩된 표와 레이아웃 표는 독립적으로 집계하고 데이터 셀은 읽지 않는다', async () => {
  const result = await review(`
    <table aria-label="운행 시각표"><caption>주간 <input value="PRIVATE_VALUE">운행</caption>
      <tr><th id="station" scope="col">정차역</th><th id="time" scope="col">도착</th></tr>
      <tr><td headers="station" colspan="2">PRIVATE_DATA
        <table role="presentation"><tr><td id="sensitive">PRIVATE_NESTED</td></tr></table>
      </td></tr>
    </table>
    <div role="table" aria-labelledby="sensitive">
      <div role="row"><span role="columnheader">제목</span><span role="cell">PRIVATE_ARIA_CELL</span></div>
    </div>`);
  assert.equal(result.total, 3);
  const [outer, inner, aria] = result.items;
  assert.equal(outer.label, '운행 시각표');
  assert.match(outer.detail, /caption 있음.*문서 행 2개.*셀 3개.*th 2개.*scope 지정 2개/);
  assert.match(outer.detail, /headers 연결 표기 1개 셀.*범위 속성 1개 셀/);
  assert.doesNotMatch(outer.detail, /확인 필요/);
  assert.match(inner.detail, /레이아웃 용도 선언.*문서 행 1개.*셀 1개/);
  assert.equal(aria.label, '셀 또는 입력 요소를 참조한 이름');
  assert.match(aria.detail, /문서 행 1개.*셀 2개.*ARIA 헤더 1개/);
  assert.doesNotMatch(JSON.stringify(result.items), /PRIVATE_/);
});

test('다른 표의 헤더, 중복 ID, 데이터 셀, 누락 ID는 headers 연결 검토 대상으로 센다', async () => {
  const result = await review(`
    <h2 id="finance">재정 지표</h2><table aria-labelledby="finance missing"><caption>재정</caption>
      <tr><th id="good" scope="rowgroup">지역</th><th id="dup" scope="wrong">이전</th><th id="dup">이후</th></tr>
      <tr><td id="entry" headers="good"></td><td headers="external"></td><td headers="missing dup"></td><td headers="entry"></td><td headers=""></td></tr>
    </table><table><caption>별도 표</caption><tr><th id="external">제목</th></tr></table>`);
  const first = result.items[0];
  assert.equal(first.label, '재정 지표');
  assert.match(first.detail, /aria-labelledby 연결 확인 필요.*scope 지정 1개.*scope 미지정 1개.*scope 값 확인 1개/);
  assert.match(first.detail, /headers 연결 표기 5개 셀.*headers 연결 확인 필요 4개 셀/);
  assert.equal(result.items[1].label, '별도 표');
});

test('80개가 넘는 표는 전체 수와 제한된 표시 목록을 따로 반환한다', async () => {
  const result = await review('<table><tr><td>1</td></tr></table>'.repeat(85));
  assert.equal(result.total, 85);
  assert.equal(result.items.length, 80);
});
