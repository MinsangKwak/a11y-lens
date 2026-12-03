'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { handle } from '../../backend-cloudflare-workers/index.js';
import { CONSENT_VERSION, LIMITS } from '../../backend-cloudflare-workers/lib/plans.js';
import { createWorld, ENV, html, moved } from './fake-supabase.mjs';

function account(world, env) {
  const origin = 'https://lens.example.org';
  const email = 'scan@example.net';
  const tokens = world.signIn(email);
  const cookie = '__Host-al-at=' + tokens.access_token + '; __Host-al-rt=' + tokens.refresh_token;
  world.user(email).consents.add(CONSENT_VERSION);
  return (url) => handle(new Request(origin + '/api/scan-url', {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  }), env, { fetch: world.fetch });
}

test('스트림 용량 초과·본문 중단은 횟수를 쓰지 않고 같은 주소의 다음 정적 검사가 정상 완료된다', async () => {
  const world = createWorld();
  const url = 'https://site.example.com/document';
  const scan = account(world, ENV);
  const headers = { 'content-type': 'text/html; charset=euc-kr' };
  world.pages.set(url, () => new Response(new Uint8Array(LIMITS.pageBytes + 1), { headers }));
  assert.equal((await (await scan(url)).json()).reason, 'size');
  world.pages.set(url, () => new Response(new ReadableStream({
    start(controller) { controller.error(new Error('connection closed')); },
  }), { headers }));
  assert.equal((await (await scan(url)).json()).reason, 'network');
  assert.equal(world.scans().length, 0);
  const original = Uint8Array.from([60, 112, 62, 176, 161, 60, 47, 112, 62]);
  world.pages.set(url, () => new Response(original, { headers }));
  const response = await scan(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-charset'), 'euc-kr');
  assert.equal(response.headers.get('x-scan-mode'), 'static');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), original);
  assert.equal(world.scans().length, 1);
});

test('리디렉션 뒤의 명시적 라우트와 렌더링 후 문서 기준 주소를 구분한다', async () => {
  const world = createWorld();
  const home = 'https://site.example.com';
  const supplied = home + '/go#home';
  const destination = home + '/app#/results';
  const final = home + '/catalog/view?tab=1#/results';
  world.pages.set(home + '/go', moved(destination));
  world.pages.set(home + '/app', html('<html><head><script type="module" src="/main.js"></script></head><body><div id="app"></div></body></html>'));
  const urls = [];
  const scan = account(world, { ...ENV, BROWSER: { async quickAction(action, options) {
    urls.push(options.url);
    return Response.json({ success: true, result: '<html><body><main><h1>검사 결과</h1></main></body></html>', meta: { finalUrl: final, status: 200 } });
  } } });
  const response = await scan(supplied);
  assert.equal(response.status, 200);
  assert.deepEqual(urls, [destination]);
  assert.equal(response.headers.get('x-final-url'), home + '/catalog/view?tab=1');
  assert.equal(world.scans()[0].path, '/catalog/view');
});
