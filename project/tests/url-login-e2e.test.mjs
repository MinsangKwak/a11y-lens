'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve-site.mjs';
import { createWorld, ENV, SUPABASE, html } from './fake-supabase.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const address = 'https://site.example.com/article?mode=private-test';
test.after(() => browser.close());

for (const blocked of [false, true]) {
  test(`홈에서 입력한 주소가 별도 탭의 로그인 뒤에도 유지된다 (세션 저장소 ${blocked ? '차단' : '허용'})`, async () => {
    const world = createWorld();
    world.pages.set(address, html('<!doctype html><html lang="ko"><head><title>기사</title></head><body><h1>공개 공지</h1></body></html>'));
    const { base, server } = await serve({ root: fileURLToPath(new URL('../../dist/site-account/', import.meta.url)), env: ENV, fetch: world.fetch });
    const context = await browser.newContext();
    const target = address + '#home';
    const logins = [];
    const scans = [];
    try {
      if (blocked) await context.addInitScript(() => {
        Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('차단', 'SecurityError'); } });
      });
      context.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/scan-url') scans.push(request.postDataJSON().url);
        else logins.push(request.url());
      });
      const page = await context.newPage();
      await page.goto(base);
      await page.fill('#quick-url', target);
      await page.click('#quick-start button');
      await page.waitForFunction(() => document.querySelector('#url')?.value.includes('#home'));
      await page.locator('#url-gate').waitFor();
      const other = await context.newPage();
      await other.goto(base + '/try/?kind=url#' + new URLSearchParams({ url: address + '#other' }));
      await other.locator('#url-login-refresh').waitFor();
      const opened = context.waitForEvent('page');
      await page.click('#url-login');
      const auth = await opened;
      const provider = auth.locator('#providers a').first();
      await provider.waitFor();
      const start = new URL(await provider.getAttribute('href'), base);
      assert.equal(start.searchParams.get('next'), '/account/#url-scan');
      const away = await context.request.get(start.href, { maxRedirects: 0 });
      assert.equal(new URL(away.headers().location).origin, SUPABASE);
      assert.ok(!away.headers().location.includes('private-test'));
      await auth.goto(base + '/api/auth/callback?code=good');
      await auth.locator('#return-to-checker button').waitFor();
      assert.equal(await auth.evaluate(() => Boolean(window.opener)), false);
      assert.equal(auth.url(), base + '/account/#url-scan');
      const closed = auth.waitForEvent('close');
      await auth.click('#close-login-tab').catch((error) => {
        if (!auth.isClosed()) throw error;
      });
      await closed;
      if (await page.locator('#url-login-refresh').isVisible()) await page.click('#url-login-refresh');
      if (blocked) {
        await page.locator('#url-form').waitFor();
        assert.equal(await page.inputValue('#url'), target);
        assert.deepEqual(scans, []);
        await page.click('#run-url');
      }
      await other.click('#url-login-refresh');
      await other.locator('#url-form').waitFor();
      assert.equal(await other.inputValue('#url'), address + '#other');
      assert.deepEqual(scans, []);
      await page.locator('#consent-yes').click();
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('마쳤'));
      assert.deepEqual(scans, [target]);
      assert.ok(logins.every((url) => !url.includes('private-test')));
      assert.equal(page.url(), base + '/try/?kind=url');
      await page.click('#again');
      const account = await context.newPage();
      await account.goto(base + '/account/');
      await account.click('#logout');
      await account.locator('#signed-out').waitFor();
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
      });
      await page.locator('#url-gate').waitFor();
      assert.equal(await page.inputValue('#url'), target);
      assert.deepEqual(scans, [target]);
    } finally {
      await context.close();
      server.close();
    }
  });
}
