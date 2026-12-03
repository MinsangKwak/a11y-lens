'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve-site.mjs';

const root = fileURLToPath(new URL('../../dist/site/', import.meta.url));
const { base, server } = await serve({ root, env: {}, fetch });
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
test.after(async () => { await browser.close(); server.close(); });

const sample = `<!doctype html><html lang="ko"><head><title>폭과 간격</title><style>
body{margin:0;font:16px/1 sans-serif}p{line-height:1;margin:0}table{width:200px}
#mobile{display:none}@media(max-width:320px){#mobile{display:block}table{width:500px}}
.scroll{width:100px;overflow-x:auto}.scroll > div{width:780px}
</style></head><body><main><h1>폭 점검</h1><p id="text" style="line-height:1 !important;margin:0 !important">줄 간격과 가로폭</p>
<p id="mobile">작은 화면</p><table id="data"><caption>자료</caption><tr><th>이름</th><th>수치</th></tr></table>
<div class="scroll"><div id="nested">안쪽 스크롤</div></div></main></body></html>`;

test('실제 미리보기의 320px 미디어 쿼리와 문서 가로 넘침을 측정하고 텍스트 간격 네 속성을 복원한다', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await page.goto(base + '/try/?kind=html');
    await page.fill('#html', sample);
    await page.click('#run');
    const review = page.locator('#viewport-review');
    await review.waitFor({ state: 'visible' });
    await review.locator('summary').click();
    const target = page.frameLocator('#target');
    const paragraph = target.locator('#text');
    const initial = await paragraph.getAttribute('style');
    const width = () => paragraph.evaluate(() => window.innerWidth);
    const normal = await width();
    assert.ok(normal > 320);
    await review.getByRole('button', { name: '화면 폭 320px' }).click();
    await page.waitForFunction(() => document.querySelector('#viewport-review [role="status"]').textContent.includes('180px 넘칩니다'));
    assert.equal(await width(), 320);
    assert.equal(await target.locator('#mobile').isVisible(), true);
    assert.match(await review.locator('ul').innerText(), /table#data.*두 방향/);
    assert.doesNotMatch(await review.locator('ul').innerText(), /#nested/);

    await review.getByRole('button', { name: '텍스트 간격 확대' }).click();
    await page.waitForFunction(() => document.querySelector('#viewport-review [role="status"]').textContent.includes('확대한 텍스트'));
    const changed = await paragraph.evaluate((element) => {
      const css = getComputedStyle(element);
      return [css.lineHeight, css.marginBlockEnd, css.letterSpacing, css.wordSpacing];
    });
    assert.deepEqual(changed, ['24px', '32px', '1.92px', '2.56px']);

    await review.getByRole('button', { name: '원래대로' }).click();
    await page.waitForFunction(() => document.querySelector('#viewport-review [role="status"]').textContent.includes('복원했습니다'));
    assert.equal(await paragraph.getAttribute('style'), initial);
    assert.equal(await width(), normal);
    assert.equal(await target.locator('#mobile').isVisible(), false);
    assert.equal(await review.locator('li').count(), 0);

    await review.getByRole('button', { name: '화면 폭 320px' }).click();
    await review.getByRole('button', { name: '텍스트 간격 확대' }).click();
    await page.click('#again');
    await page.click('#run');
    await review.waitFor({ state: 'visible' });
    assert.equal(await width(), normal);
    assert.equal(await paragraph.getAttribute('style'), initial);
    assert.equal(await review.locator('details').evaluate((node) => node.open), false);
  } finally {
    await page.close();
  }
});

test('미리보기 응답을 받지 못하면 측정 실패를 알리고 다시 측정할 수 있다', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.addInitScript(() => {
      if (window !== window.top) return;
      window.addEventListener('message', (event) => {
        if (event.data?.type !== 'viewport-reviewed' || !document.body.hasAttribute('data-drop-preview')) return;
        event.stopImmediatePropagation();
        document.body.removeAttribute('data-drop-preview');
      }, true);
    });
    await page.goto(base + '/try/?kind=html');
    await page.fill('#html', '<!doctype html><html lang="ko"><head><title>안내</title></head><body><main><h1>안내</h1></main></body></html>');
    await page.click('#run');
    const review = page.locator('#viewport-review');
    await review.locator('summary').click();
    await page.evaluate(() => document.body.setAttribute('data-drop-preview', ''));
    await review.getByRole('button', { name: '다시 측정' }).click();
    const status = review.getByRole('status');
    await status.filter({ hasText: '측정하지 못했습니다' }).waitFor();
    assert.doesNotMatch(await status.innerText(), /넘침은 없습니다/);
    await review.getByRole('button', { name: '다시 측정' }).click();
    await status.filter({ hasText: '가로 넘침은 없습니다' }).waitFor();
  } finally {
    await page.close();
  }
});
