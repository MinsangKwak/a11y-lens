import { strict as assert } from 'node:assert';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { serve } from '../serve-site.mjs';
import { createWorld, ENV, html } from './fake-supabase.mjs';

const shell = '<!doctype html><html lang="ko"><head><title>별자리</title><script type="module" src="/app.js"></script></head><body><div id="root" role="main" aria-label="운세"></div><button hidden>로그인</button><noscript>스크립트를 켜 주세요.</noscript></body></html>';
const world = createWorld();
world.pages.set('https://site.example.com/', html(shell));
const { base, server } = await serve({ root: fileURLToPath(new URL('../../dist/site-account/', import.meta.url)), env: ENV, fetch: world.fetch });
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });

test.after(async () => {
  await browser.close();
  server.close();
});

test('주소의 초기 문서만 읽으면 통과를 표시하지 않고 결과 복원 후에도 가져오기로 이어진다', async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(base + '/account/');
    const provider = page.locator('#providers a').first();
    await provider.waitFor();
    await context.request.get(base + await provider.getAttribute('href'), { maxRedirects: 0 });
    await page.goto(base + '/api/auth/callback?code=good');
    await page.locator('#signed-in').waitFor();
    await page.goto(base + '/try/?kind=url');
    await page.fill('#url', 'https://site.example.com/#home');
    await page.click('#run-url');
    await page.click('#consent-yes');
    const recover = page.locator('#source-notes').getByRole('button', { name: '렌더링된 화면 가져오기' });
    await recover.waitFor();
    assert.match(await page.locator('#summary').innerText(), /초기 문서만 검사됨/);
    assert.match(await page.locator('#contrast').innerText(), /측정할 글자가 없어/);
    assert.doesNotMatch(await page.locator('#contrast').innerText(), /모두 기준을 넘었습니다/);
    assert.match(await page.locator('#issues').innerText(), /초기 문서/);
    assert.equal(world.scans().length, 1);
    assert.equal(world.scans()[0].summary, null, '빈 셸을 완료한 화면으로 기록하지 않는다');
    await page.goto(base + '/history/');
    assert.match(await page.locator('#work-list').innerText(), /초기 문서만 검사됨/);
    await page.locator('#work-list a').first().click();
    await recover.click();
    assert.equal(await page.locator('input[name="kind"][value="html"]').isChecked(), true);
    assert.equal(await page.locator('#rendered-import-help').evaluate((details) => details.open), true);
    assert.equal(await page.locator('#rendered-import-help > summary').evaluate((node) => node === document.activeElement), true);
  } finally {
    await context.close();
  }
});

test('규칙만 골라도 빈 셸을 인식하고 이미지 화면은 명암비 대상 없음과 규칙 결과를 구분한다', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(base + '/try/');
    await page.uncheck('#scope-contrast');
    await page.click('#to-source');
    await page.check('input[name="kind"][value="html"]');
    await page.fill('#html', shell);
    await page.click('#run');
    await page.locator('#source-notes button').waitFor();
    assert.match(await page.locator('#summary').innerText(), /초기 문서만 검사됨/);
    assert.doesNotMatch(await page.locator('#summary').innerText(), /명암비/);
    await page.click('#restart');
    await page.check('#scope-contrast');
    await page.click('#to-source');
    await page.fill('#html', '<!doctype html><html lang="ko"><head><title>이미지</title><script type="module"></script></head><body><main><img width="80" height="40"></main></body></html>');
    await page.click('#run');
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('마쳤'));
    assert.match(await page.locator('#summary').innerText(), /명암비 측정 대상 없음/);
    assert.doesNotMatch(await page.locator('#summary').innerText(), /초기 문서만/);
    assert.match(await page.locator('#issues').innerText(), /image-alt/);
    assert.match(await page.locator('#compare-note').innerText(), /개선 여부를 비교할 수 없습니다/);
  } finally {
    await page.close();
  }
});
