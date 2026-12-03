'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve-site.mjs';
import { handle } from '../../backend-cloudflare-workers/index.js';
import { CONSENT_VERSION, FREE, LIMITS } from '../../backend-cloudflare-workers/lib/plans.js';
import { createWorld, ENV, html } from './fake-supabase.mjs';

const site = 'https://site.example.com';
const target = site + '/app?theme=light';
const lens = 'https://lens.example.org';
const shell = '<!doctype html><html lang="ko"><head><title>예약</title><link rel="stylesheet" href="/app.css"><script type="module" src="/app.js"></script></head><body><main id="root"></main></body></html>';
const css = 'body {background: white} h1 {color: #aaa}';
const script = `setTimeout(() => {
  const heading = document.createElement('h1');
  heading.textContent = location.hash === '#schedule' ? '예약 일정' : '예약 홈';
  document.querySelector('main').append(heading);
}, 350);`;
const rendered = '<!doctype html><html lang="ko"><head><title>예약</title></head><body><main><h1>예약 일정</h1></main></body></html>';
const success = (document) => Response.json({ success: true, result: document });
const failure = (status, message) => Response.json({ success: false, errors: [{ message }] }, { status });

function scenario(binding) {
  const world = createWorld();
  const env = { ...ENV, BROWSER: binding };
  world.pages.set(target, html(shell));
  world.pages.set(site + '/app.css', html(css, 'text/css'));
  function account(email) {
    const tokens = world.signIn(email);
    world.user(email).consents.add(CONSENT_VERSION);
    return '__Host-al-at=' + tokens.access_token + '; __Host-al-rt=' + tokens.refresh_token;
  }
  function scan(cookie, url = target + '#schedule') {
    return handle(new Request(lens + '/api/scan-url', {
      method: 'POST',
      headers: { origin: lens, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    }), env, { fetch: world.fetch });
  }
  return { world, env, account, scan };
}

test('느린 해시 화면의 주소를 한 번 제출하면 렌더링과 명암비 검사까지 끝난다', { timeout: 30000 }, async () => {
  const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  const calls = [];
  const binding = {
    async quickAction(action, options) {
      assert.equal(action, 'content');
      calls.push(options.url);
      const isolated = await browser.newContext();
      try {
        // 운영 렌더러의 반환 형식을 따르되 이 브라우저의 요청은 전부 시험 픽스처로 응답한다.
        await isolated.route('**/*', (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== site) return route.abort();
          const path = url.pathname;
          if (path === '/app') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: shell });
          if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: script });
          if (path === '/app.css') return route.fulfill({ contentType: 'text/css', body: css });
          return route.abort();
        });
        const tab = await isolated.newPage();
        await tab.goto(options.url, { waitUntil: 'domcontentloaded' });
        await tab.locator(options.waitForSelector.selector).first().waitFor({ timeout: options.waitForSelector.timeout });
        await delay(options.waitForTimeout);
        return success(await tab.content());
      } finally {
        await isolated.close();
      }
    },
  };
  const { world, env } = scenario(binding);
  const { base, server } = await serve({ root: fileURLToPath(new URL('../../dist/site-account/', import.meta.url)), env, fetch: world.fetch });
  try {
    const page = await browser.newPage();
    await page.goto(base + '/account/');
    const provider = page.locator('#providers a').first();
    await provider.waitFor();
    await page.request.get(base + await provider.getAttribute('href'), { maxRedirects: 0 });
    await page.goto(base + '/api/auth/callback?code=good');
    await page.locator('#signed-in').waitFor();
    await page.goto(base + '/try/?kind=url');
    await page.fill('#url', target + '#schedule');
    const requests = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/scan-url') requests.push(request.postDataJSON().url);
    });
    const finished = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/scan-finish');
    await page.click('#run-url');
    await page.click('#consent-yes');
    await page.locator('#url-form').evaluate((form) => {
      for (let i = 0; i < 12; i++) form.requestSubmit();
    });
    await page.frameLocator('#target').getByRole('heading', { name: '예약 일정' }).waitFor();
    assert.equal((await finished).status(), 200);
    assert.match(await page.locator('#summary').innerText(), /텍스트 요소 [1-9]\d*개 검사/);
    assert.match(await page.locator('#contrast').innerText(), /예약 일정/);
    assert.deepEqual(calls, [target + '#schedule']);
    assert.deepEqual(requests, calls);
    assert.equal(world.scans().length, 1);
    const [record] = world.scans();
    assert.deepEqual([record.host, record.path, record.summary.scanned, record.summary.fail], ['site.example.com', '/app', 1, 1]);
    assert.equal(JSON.stringify(record).includes('theme=light'), false);
    assert.equal(JSON.stringify(record).includes('#schedule'), false);
  } finally {
    await browser.close();
    server.close();
  }
});

test('동일한 주소에 32개 계정이 겹쳐도 진행 중인 브라우저는 하나이고 거절된 요청은 차감하지 않는다', { timeout: 15000 }, async () => {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  let browserCalls = 0;
  const { account, scan, world } = scenario({
    async quickAction() {
      browserCalls += 1;
      entered.resolve();
      await gate.promise;
      return success(rendered);
    },
  });
  const cookies = Array.from({ length: 32 }, (_, i) => account('burst-' + i + '@example.com'));
  const first = scan(cookies[0]);
  try {
    await entered.promise;
    const queue = await Promise.all(cookies.slice(1).map((cookie) => scan(cookie)));
    assert.equal(queue.length, 31);
    for (const result of queue) {
      assert.equal(result.status, 429);
      assert.equal((await result.json()).reason, 'render-busy');
    }
  } finally {
    gate.resolve();
  }
  assert.equal((await first).status, 200);
  assert.equal(browserCalls, 1);
  assert.equal(world.scans().length, 1);
  assert.equal(world.user('burst-0@example.com').used, 1);
  for (let i = 1; i < cookies.length; i++) assert.equal(world.user('burst-' + i + '@example.com').used, 0);
});

test('렌더러 과부하·시간 초과·빈 결과 후 다시 검사하고 계정 한도에 도달하면 호출을 멈춘다', async () => {
  const responses = [
    () => failure(429, 'Too many requests'),
    () => failure(504, 'Navigation timeout'),
    () => success(shell),
    () => success(rendered),
  ];
  let calls = 0;
  const { account, scan, world } = scenario({
    async quickAction() {
      await delay(1);
      return responses[calls++]();
    },
  });
  const email = 'retry@example.com';
  const cookie = account(email);
  world.user(email).used = FREE.dailyScans - 1;
  for (const reason of ['render-busy', 'render-timeout', 'render-incomplete']) {
    const response = await scan(cookie);
    assert.equal(response.ok, false);
    assert.equal((await response.json()).reason, reason);
    assert.equal(world.user(email).used, FREE.dailyScans - 1);
    assert.equal(world.scans().length, 0);
  }
  const retry = await scan(cookie);
  assert.equal(retry.status, 200);
  assert.equal(retry.headers.get('x-scan-mode'), 'rendered');
  assert.match(await retry.text(), /예약 일정/);
  const quota = await scan(cookie);
  assert.equal(quota.status, 429);
  assert.equal((await quota.json()).error, 'quota');
  assert.equal(world.scans().length, 1);
  assert.equal(calls, 4);
});

test('서로 다른 동적 경로가 몰릴 때 렌더러 한도를 지키고 정적 페이지는 계속 처리한다', { timeout: 15000 }, async () => {
  const gate = Promise.withResolvers();
  const atCapacity = Promise.withResolvers();
  let live = 0;
  let peaks = 0;
  const { account, scan, world } = scenario({
    async quickAction() {
      live += 1;
      peaks = Math.max(peaks, live);
      if (live === LIMITS.concurrentRenders) atCapacity.resolve();
      await gate.promise;
      live -= 1;
      return success(rendered);
    },
  });
  const all = 32;
  const cookies = Array.from({ length: all }, (_, i) => account('route-' + i + '@example.com'));
  const first = cookies.slice(0, LIMITS.concurrentRenders).map((cookie, i) => scan(cookie, target + '#route-' + i));
  const remaining = cookies.slice(LIMITS.concurrentRenders);
  try {
    await atCapacity.promise;
    const busy = await Promise.all(remaining.map((cookie, i) => scan(cookie, target + '#route-' + (i + LIMITS.concurrentRenders))));
    for (const response of busy) {
      assert.equal(response.status, 429);
      assert.ok(Number(response.headers.get('retry-after')) > 0);
      assert.equal((await response.json()).reason, 'render-busy');
    }
    world.pages.set(site + '/contact', html('<main><h1>연락처</h1></main>'));
    const staticPage = await scan(remaining[0], site + '/contact');
    assert.equal(staticPage.status, 200);
    assert.equal(staticPage.headers.get('x-scan-mode'), 'static');
  } finally {
    gate.resolve();
  }
  assert.deepEqual((await Promise.all(first)).map((r) => r.status), first.map(() => 200));
  assert.equal(peaks, LIMITS.concurrentRenders);
  assert.equal(world.scans().length, LIMITS.concurrentRenders + 1);
});

test('남은 횟수가 하나일 때 두 탭의 다른 화면이 동시에 완성돼도 한 번만 차감한다', { timeout: 10000 }, async () => {
  const bothRendering = Promise.withResolvers();
  let calls = 0;
  const { account, scan, world } = scenario({
    async quickAction() {
      calls += 1;
      if (calls === 2) bothRendering.resolve();
      await bothRendering.promise;
      return success(rendered);
    },
  });
  const email = 'two-tabs@example.com';
  const cookie = account(email);
  world.user(email).used = FREE.dailyScans - 1;
  const replies = await Promise.all([scan(cookie, target + '#home'), scan(cookie, target + '#schedule')]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 429]);
  assert.equal((await replies.find((r) => r.status === 429).json()).error, 'quota');
  assert.equal(world.user(email).used, FREE.dailyScans);
  assert.equal(world.scans().length, 1);
});
