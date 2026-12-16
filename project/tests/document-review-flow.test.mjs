'use strict';
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve-site.mjs';
import { launchBrowser } from './browser.mjs';

const browser = await launchBrowser();
const { base, server } = await serve({ root: fileURLToPath(new URL('../../dist/site/', import.meta.url)) });
test.after(async () => { await browser.close(); server.close(); });

// 보고서 파일 형식은 내보내기 묶음 안에 있다. 닫혀 있으면 펼친 뒤 고른다
const openExport = async (page) => {
  if ((await page.locator('#export-menu').getAttribute('open')) === null) await page.click('#export-menu > summary');
};

test('결과에서 실제 문서의 일곱 목록과 위치·페이지 이동, 320px 재배치, HTML 보고서를 사용한다', async () => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 820 } });
  try {
    await page.goto(base + '/try/?kind=html');
    const headings = Array.from({ length: 12 }, (_, index) => '<h2>항목 ' + (index + 1) + '</h2>').join('');
    await page.fill('#html', '<!doctype html><html lang="ko"><title>검토 예제</title><style>body{margin:0}.wide{width:560px}</style><main><h1>서비스 신청</h1><div class="wide">고정 폭 안내</div><label>이메일 <input type="email" value="private@example.com" required></label><button style="width:20px;height:20px">신청</button><table><caption>요금</caption><tr><th scope="col">종류</th><td>일반</td></tr></table><img alt="이용 절차">' + headings + '</main></html>');
    await page.click('#run');
    await page.locator('#document-review > summary').waitFor();
    await page.locator('#document-review > summary').focus();
    await page.keyboard.press('Enter');
    const list = page.locator('#review-items');
    await list.getByText('서비스 신청', { exact: false }).first().waitFor();
    assert.equal(await list.locator('li').count(), 10);
    await page.click('#review-next');
    await list.getByText(/항목 12/).first().waitFor();
    for (const [kind, expected] of [['landmarks', /main|본문|주요/], ['images', /이용 절차/], ['focus', /이메일/], ['tables', /요금/], ['targets', /20/], ['forms', /이메일/]]) {
      await page.selectOption('#review-kind', kind);
      await list.getByText(expected).first().waitFor();
    }
    assert.doesNotMatch(await list.innerText(), /private@example/);
    await list.getByRole('button', { name: /이메일.*미리보기/ }).click();
    await page.getByText('미리보기에 해당 위치를 표시했습니다.').waitFor();
    const viewport = page.locator('#viewport-review');
    await viewport.locator('summary').click();
    await viewport.getByRole('button', { name: '화면 폭 320px' }).click();
    await page.waitForFunction(() => document.querySelector('#viewport-review [role=status]').textContent.includes('240'));
    await viewport.getByRole('button', { name: '텍스트 간격 확대' }).click();
    await page.waitForFunction(() => document.querySelector('#viewport-review button[aria-pressed="true"]') !== null);
    await openExport(page);
    const receipt = page.waitForEvent('download');
    await page.click('#download-html');
    const file = await receipt;
    assert.equal(file.suggestedFilename(), 'a11y-lens-report.html');
    const html = await readFile(await file.path(), 'utf8');
    assert.match(html, /붙여넣은 HTML/);
    assert.doesNotMatch(html, /private@example/);
    await page.click('#again');
    await page.fill('#html', '<!doctype html><html lang="ko"><title>수정본</title><main><h1>수정된 서비스</h1></main></html>');
    await page.click('#run');
    await page.locator('#document-review > summary').waitFor();
    assert.equal(await viewport.getByRole('button', { name: '화면 폭 320px', includeHidden: true }).getAttribute('aria-pressed'), 'false');
    await page.locator('#document-review > summary').click();
    await page.selectOption('#review-kind', 'headings');
    await list.getByText(/수정된 서비스/).first().waitFor();
    assert.doesNotMatch(await list.innerText(), /서비스 신청/);
    await page.goto(base + '/try/?resume=1');
    await page.locator('#preview-empty').waitFor();
    assert.equal(await page.locator('#document-review').isHidden(), true);
    assert.equal(await viewport.isHidden(), true);
    assert.equal(await page.locator('#download-html').isEnabled(), true);
  } finally { await page.close(); }
});

test('홈의 문서 구조 예시는 로그인과 URL 검사 없이 결과의 실제 제목을 연다', async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  try {
    const requests = [];
    page.on('request', (request) => requests.push(new URL(request.url()).pathname));
    await page.goto(base);
    await page.getByRole('link', { name: '예제로 문서 구조 살펴보기' }).click();
    await page.locator('#review-items').getByText('가을 금리 우대 이벤트', { exact: true }).waitFor();
    assert.equal(await page.locator('#document-review').evaluate((box) => box.open), true);
    assert.ok(!requests.includes('/api/scan-url'));
    assert.ok(!requests.includes('/api/scan-finish'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally { await page.close(); }
});
