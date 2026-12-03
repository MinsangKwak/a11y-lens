'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve-site.mjs';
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

test('주소 검사에 필요한 렌더러가 없으면 빈 통과를 기록하지 않고 같은 주소를 다시 시도할 수 있다', async () => {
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
    await page.waitForFunction(() => document.querySelector('#url-status').textContent.includes('클라우드 브라우저를 사용할 수 없습니다'));
    assert.equal(await page.locator('#run-url').isEnabled(), true);
    assert.equal(await page.locator('#url').inputValue(), 'https://site.example.com/#home');
    assert.equal(await page.locator('#step-result').isHidden(), true);
    assert.equal(world.scans().length, 0);
    await page.click('#url-rendered-import');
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

test('홈에서 주소를 한 번 제출하고, 이탈한 요청과 일시 오류를 구분해 다시 검사한다', async () => {
  const page = await browser.newPage();
  const requests = [];
  let arrive;
  let release;
  const first = new Promise((done) => { arrive = done; });
  const wait = new Promise((done) => { release = done; });
  try {
    await page.route('**/api/me', (route) => route.fulfill({ json: { configured: true, user: {}, limits: {}, status: { consent: true, plan: 'free', used: 0, daily: 5, bonus: 0 } } }));
    await page.route('**/api/scan-finish', (route) => route.fulfill({ json: { ok: true } }));
    await page.route('**/api/scan-url', async (route) => {
      requests.push(route.request().postDataJSON().url);
      const attempt = requests.length;
      if (attempt === 1) {
        arrive();
        await wait;
      }
      if (attempt === 2) {
        await route.fulfill({ status: 429, json: { error: 'fetch', reason: 'render-busy' } });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'x-charset': 'utf-8', 'x-scan-id': 'test-scan', 'x-final-url': 'https://site.example.com/?private=5555', 'x-scan-mode': 'rendered' },
        body: '<!doctype html><html lang="ko"><head><title>안내</title></head><body><main><h1>검사 결과</h1></main></body></html>',
      }).catch(() => {});
    });
    const address = 'https://site.example.com/?private=5555#token=9999';
    await page.goto(base + '/try/?kind=url#' + new URLSearchParams({ url: address, start: 'shared-link' }));
    await page.locator('#url-form').waitFor({ state: 'visible' });
    assert.deepEqual(requests, []);
    await page.goto(base + '/');
    await page.fill('#quick-url', address);
    await page.locator('#quick-start button').click();
    await page.waitForURL('**/try/?kind=url');
    await first;
    await page.check('input[name="kind"][value="sample"]');
    release();
    await page.check('input[name="kind"][value="url"]');
    await page.click('#run-url');
    await page.waitForFunction(() => document.getElementById('url-status').textContent.includes('브라우저의 사용량'));
    assert.equal(await page.locator('#step-result').isHidden(), true);
    assert.equal(await page.locator('#run-url').isEnabled(), true);
    await page.click('#run-url');
    await page.waitForFunction(() => document.getElementById('url-status').textContent.includes('검사를 마쳤습니다'));
    assert.deepEqual(requests, [address, address, address]);
    assert.match(await page.locator('#summary').innerText(), /렌더링된 화면 검사/);
    assert.doesNotMatch(await page.locator('#preview-title').innerText(), /5555|9999/);
    await page.goto(base + '/try/?resume=1');
    await page.click('#again');
    await page.fill('#url', address);
    await page.click('#run-url');
    await page.waitForFunction(() => document.getElementById('url-status').textContent.includes('검사를 마쳤습니다'));
    assert.equal(await page.locator('#compare').isVisible(), true);
    assert.equal(requests.length, 4);
    const storage = await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]));
    assert.doesNotMatch(storage, /private=5555|token=9999/);
  } finally {
    release();
    await page.close();
  }
});
