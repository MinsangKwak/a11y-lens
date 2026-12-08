'use strict';
// visits.test.mjs — 방문 집계와 운영 수치의 경계. 무엇을 세고 무엇을 세지 않는지, 누가 수치를 볼 수 있는지 본다.
// DB 쪽의 최종 확인(받는 값의 꼴, 하루 줄 수, 운영자 판단)은 backend-cloudflare-workers/supabase/test/web.test.sql 이 실제 SQL 로 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { handle } from '../../backend-cloudflare-workers/index.js';
import { PAGES, visitOf } from '../../backend-cloudflare-workers/lib/visits.js';
import { COOKIE } from '../../backend-cloudflare-workers/lib/session.js';
import { adminView, jobStatus, megabytes, sourceLabel } from '../../frontend-vanilla-js/lib/admin-view.js';
import { createWorld, ENV } from './fake-supabase.mjs';

const ORIGIN = 'https://lens.example.org';
const BROWSER = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36', 'sec-fetch-dest': 'document', accept: 'text/html' };
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

const request = (path, headers = {}, method = 'GET') => new Request(ORIGIN + path, { method, headers: { ...BROWSER, ...headers } });
const judge = (path, headers, method) => {
  const made = request(path, headers, method);
  return visitOf(made, new URL(made.url));
};

// 화면 요청을 Worker 에 넣고, 응답 뒤로 미뤄 둔 집계가 끝날 때까지 기다린다
const open = async (world, path, headers = {}, env = ENV) => {
  const pending = [];
  const assets = { fetch: async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }) };
  const response = await handle(request(path, headers), { ...env, ASSETS: assets }, { fetch: world.fetch, waitUntil: (promise) => pending.push(promise) });
  await Promise.all(pending);
  return response;
};

test('유입 표시: 바로 열기 · 사이트 안 이동 · 다른 사이트 · from 값을 가른다', () => {
  assert.deepEqual(judge('/'), { path: '/', source: 'direct' });
  assert.deepEqual(judge('/try/', { referer: `${ORIGIN}/` }), { path: '/try/', source: 'internal' });
  assert.deepEqual(judge('/about/', { referer: 'https://www.Example.com/jobs?id=7' }), { path: '/about/', source: 'ref:www.example.com' });
  assert.deepEqual(judge('/?from=resume'), { path: '/', source: 'resume' });
  // from 값이 다른 사이트의 링크보다 앞선다. 이력서에 적은 주소를 누가 다른 곳에 옮겨 붙여도 같은 이름으로 센다
  assert.deepEqual(judge('/?from=resume', { referer: 'https://mail.example.com/' }), { path: '/', source: 'resume' });
});

test('from 값은 24자까지의 영문 소문자 · 숫자 · 붙임표만 받는다', () => {
  assert.equal(judge(`/?from=${'a'.repeat(24)}`).source, 'a'.repeat(24));
  assert.equal(judge(`/?from=${'a'.repeat(25)}`).source, 'direct');
  for (const bad of ['Resume', 'a b', 'a/b', '<x>', '이력서', '']) assert.equal(judge(`/?from=${encodeURIComponent(bad)}`).source, 'direct', bad);
});

test('검사한 주소나 질의 문자열은 유입 표시에 실리지 않는다', () => {
  const visit = judge('/try/?source=url&from=portfolio&q=secret', { referer: 'https://ref.example.com/path/private?token=abc' });
  assert.deepEqual(visit, { path: '/try/', source: 'portfolio' });
  const other = judge('/try/?q=secret', { referer: 'https://ref.example.com/path/private?token=abc' });
  assert.deepEqual(other, { path: '/try/', source: 'ref:ref.example.com' });
  // 호스트 이름으로 볼 수 없는 값은 이름을 남기지 않는다
  assert.equal(judge('/', { referer: `https://${'a'.repeat(71)}.example.com/` }).source, 'ref:other');
});

test('사람이 브라우저로 연 화면만 센다', () => {
  assert.equal(judge('/', {}, 'HEAD'), null);
  assert.equal(judge('/site.css'), null);
  assert.equal(judge('/admin/'), null);
  assert.equal(judge('/try'), null);
  assert.equal(judge('/nothing/'), null);
  assert.equal(judge('/', { 'sec-fetch-dest': 'empty' }), null);
  assert.equal(judge('/', { 'sec-fetch-dest': 'iframe' }), null);
  assert.equal(judge('/', { 'sec-purpose': 'prefetch;prerender' }), null);
  for (const agent of ['', 'Googlebot/2.1 (+http://www.google.com/bot.html)', 'curl/8.4.0', 'facebookexternalhit/1.1', 'Mozilla/5.0 HeadlessChrome/140.0', 'Slackbot-LinkExpanding 1.0', 'python-requests/2.32']) {
    assert.equal(judge('/', { 'user-agent': agent }), null, agent);
  }
  // sec-fetch-dest 를 보내지 않는 브라우저는 accept 로 본다
  const old = new Request(`${ORIGIN}/`, { headers: { 'user-agent': BROWSER['user-agent'], accept: 'text/html,application/xhtml+xml' } });
  assert.deepEqual(visitOf(old, new URL(old.url)), { path: '/', source: 'direct' });
  const script = new Request(`${ORIGIN}/`, { headers: { 'user-agent': BROWSER['user-agent'], accept: '*/*' } });
  assert.equal(visitOf(script, new URL(script.url)), null);
});

test('세는 화면 목록이 wrangler 설정 · 빌드한 화면과 같다', async () => {
  const wrangler = await read('backend-cloudflare-workers/wrangler.jsonc');
  const first = JSON.parse(/"run_worker_first": (\[[^\]]*\])/.exec(wrangler)[1]);
  // 다른 언어의 화면은 /en/* · /ko/* 로 한꺼번에 받는다
  assert.deepEqual(first, ['/api/*', ...PAGES.filter((page) => !/^\/(en|ko)\//.test(page)), '/en/*', '/ko/*']);
  // 운영 화면은 세지 않고, 그 밖에 메뉴가 붙는 화면은 빠짐없이 센다
  const { readdir } = await import('node:fs/promises');
  const dist = new URL('../../dist/site-account/', import.meta.url);
  const built = (await readdir(dist, { recursive: true })).map((file) => file.split('\\').join('/')).filter((file) => /^(en\/)?([a-z-]+\/)?index\.html$/.test(file)).map((file) => `/${file.slice(0, -'index.html'.length)}`);
  // 시험용 빌드는 한국어가 처음 보이는 배치라 /ko/ 아래의 화면이 없다
  assert.deepEqual([...PAGES.filter((page) => !page.startsWith('/ko/')), '/admin/', '/en/admin/'].sort(), built.sort());
});

test('화면을 열면 한 번 세고, 집계에는 경로와 유입 표시만 간다', async () => {
  const world = createWorld();
  const seen = [];
  const outbound = world.fetch;
  world.fetch = (input, init) => {
    if (String(input).includes('web_count_visit')) seen.push({ body: JSON.parse(init.body), headers: init.headers });
    return outbound(input, init);
  };
  const tokens = world.signIn();
  const response = await open(world, '/try/?from=resume&q=secret', { referer: 'https://ref.example.com/x', cookie: `${COOKIE.access}=${tokens.access_token}`, 'x-forwarded-for': '203.0.113.9' });
  assert.equal(response.status, 200);
  assert.deepEqual(world.visits, [{ path: '/try/', source: 'resume', hits: 1 }]);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].body, { p_path: '/try/', p_source: 'resume' });
  // 로그인한 사람의 화면도 공개 키로만 센다. 누구의 방문인지 DB 가 알 수 없다
  assert.equal(seen[0].headers.authorization, `Bearer ${ENV.SUPABASE_PUBLISHABLE_KEY}`);
  assert.deepEqual(Object.keys(seen[0].headers).sort(), ['apikey', 'authorization', 'content-type']);
  await open(world, '/try/?from=resume');
  await open(world, '/guide/', { referer: `${ORIGIN}/try/` });
  assert.deepEqual(world.visits, [{ path: '/try/', source: 'resume', hits: 2 }, { path: '/guide/', source: 'internal', hits: 1 }]);
});

test('자산 · 로봇 · 로그인을 끈 배포는 세지 않고, 집계가 실패해도 화면은 열린다', async () => {
  const world = createWorld();
  await open(world, '/site.css', { 'sec-fetch-dest': 'style' });
  await open(world, '/', { 'user-agent': 'Googlebot/2.1' });
  await open(world, '/', {}, { SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '' });
  assert.deepEqual(world.visits, []);
  const broken = { fetch: async () => { throw new Error('down'); } };
  assert.equal((await open(broken, '/')).status, 200);
});

test('운영 수치는 운영자에게만 주고, 그 밖에는 없는 길처럼 답한다', async () => {
  const world = createWorld();
  const stats = (cookie) => handle(new Request(`${ORIGIN}/api/admin/stats`, { headers: cookie ? { cookie } : {} }), ENV, { fetch: world.fetch });
  const missing = await handle(new Request(`${ORIGIN}/api/nothing`), ENV, { fetch: world.fetch });
  const guest = await stats();
  assert.equal(guest.status, 404);
  assert.deepEqual(await guest.json(), await missing.json());

  const member = world.signIn('member@example.com');
  const denied = await stats(`${COOKIE.access}=${member.access_token}`);
  assert.equal(denied.status, 404);
  assert.deepEqual(await denied.json(), { error: 'not_found' });

  const owner = world.signIn('owner@example.com');
  world.user('owner@example.com').admin = true;
  await open(world, '/?from=resume');
  await open(world, '/about/', { referer: `${ORIGIN}/` });
  const allowed = await stats(`${COOKIE.access}=${owner.access_token}`);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('cache-control'), 'no-store');
  const body = (await allowed.json()).stats;
  assert.equal(body.views, 2);
  assert.equal(body.entries, 1);
  assert.deepEqual(body.bySource, [{ source: 'resume', hits: 1 }]);
  // 집계 수치만 나간다. 계정의 이메일이 섞이지 않는다
  assert.equal(JSON.stringify(body).includes('@'), false);

  // 다른 곳에서 새로 로그인해 밀려난 운영자의 로그인으로는 볼 수 없다
  world.signIn('owner@example.com');
  assert.equal((await stats(`${COOKIE.access}=${owner.access_token}`)).status, 404);
});

test('운영 화면의 글자: 유입 이름 · 보관 작업 상태 · 비율', () => {
  assert.equal(sourceLabel('direct'), '바로 열기(주소 입력 · 즐겨찾기 · 앱)');
  assert.equal(sourceLabel('ref:www.example.com'), 'www.example.com의 링크');
  assert.equal(sourceLabel('ref:other'), '다른 사이트의 링크');
  assert.equal(sourceLabel('resume'), 'from=resume');
  assert.equal(jobStatus({ active: false, status: 'succeeded' }), '꺼짐');
  assert.equal(jobStatus({ active: true, status: null }), '아직 실행 전');
  assert.equal(jobStatus({ active: true, status: 'failed' }), '실패');
  assert.equal(megabytes(5_000_000), '5.0MB');

  const view = adminView({ days: 30, scans: 6, files: 2, byWeek: [{ week: '2026-11-23', views: 10, entries: 5, signups: 0, scans: 1, files: 0 }, { week: '2026-11-30', views: 30, entries: 15, signups: 1, scans: 5, files: 2 }], views: 40, entries: 20, accounts: 3, accountsNew: 1, scansWeek: 4, urlScans: 2, fileScans: 1, storedBytes: 1_500_000,
    byDay: [{ day: '2026-11-29', views: 10, entries: 5 }, { day: '2026-11-30', views: 30, entries: 15 }],
    bySource: [{ source: 'resume', hits: 12 }], byPath: [{ path: '/', hits: 25 }], jobs: [{ name: 'web-retention', active: true, last: '2026-11-29T18:17:00Z', status: 'succeeded' }] });
  assert.equal(view.note, '유입 대비 새 가입은 5.0%입니다.');
  assert.deepEqual(view.days.map((day) => [day.label, day.share]), [['2026-11-30', 1], ['2026-11-29', 10 / 30]]);
  // 주 단위 추이는 최근 주가 위로 오고, 유입이 있는 주에만 가입 비율을 적는다
  assert.deepEqual(view.weeks.map((week) => [week.label, week.entries, week.signups, week.rate, week.scans]), [['11. 30. 주', '15', '1', '6.7%', '7'], ['11. 23. 주', '5', '0', '0.0%', '1']]);
  assert.equal(adminView({ days: 91, byWeek: [{ week: '2026-11-30', views: 0, entries: 0, signups: 0, scans: 0, files: 0 }] }).weeks[0].rate, '-');
  // 날짜별 표는 최근 14일만 보여 준다
  const long = adminView({ days: 91, byDay: Array.from({ length: 91 }, (_, i) => ({ day: `d${i}`, views: i, entries: 0 })) });
  assert.deepEqual([long.days.length, long.days[0].label, long.days[13].label], [14, 'd90', 'd77']);
  assert.deepEqual(view.jobs, [{ name: 'web-retention', status: '성공', last: '11. 30. 03:17' }]);
  // 유입이 없으면 0 으로 나누지 않는다. 빠진 값은 0 으로 읽는다
  const empty = adminView({ days: 30 });
  assert.equal(empty.note, '유입이 생기면 가입 비율을 함께 보여 줍니다.');
  assert.deepEqual(empty.days, []);
  assert.equal(empty.figures[0][1], '0');
});

test('처리방침과 사용 안내가 방문 집계의 항목과 보관 기간을 적는다', async () => {
  const privacy = await read('frontend-vanilla-js/privacy/index.html');
  assert.match(privacy, /화면을 연 횟수를 날짜, 화면 경로, 유입 표시/);
  assert.match(privacy, /화면 조회 집계와 날짜별 검사 건수\(누구의 검사인지는 남기지 않는 합계\)는 400일이 지나면 삭제합니다/);
  const sql = await read('backend-cloudflare-workers/supabase/web-admin.sql');
  assert.match(sql, /v\.day < \(now\(\) at time zone 'Asia\/Seoul'\)::date - 400/);
  assert.match(sql, /c\.day < \(now\(\) at time zone 'Asia\/Seoul'\)::date - 400/);
  assert.match(await read('frontend-vanilla-js/guide/index.html'), /방문 분석\(Google Analytics\)은 동의한 브라우저에서만 불러오며/);
});
