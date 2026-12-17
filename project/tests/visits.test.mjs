'use strict';
// visits.test.mjs — 방문 집계와 운영 수치의 경계. 무엇을 세고 무엇을 세지 않는지, 누가 수치를 볼 수 있는지 본다.
// DB 쪽의 최종 확인(받는 값의 꼴, 하루 줄 수, 운영자 판단)은 backend-cloudflare-workers/supabase/test/web.test.sql 이 실제 SQL 로 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { handle } from '../../backend-cloudflare-workers/index.js';
import { OPERATOR, PAGES, SEEN_COOKIE, agentOf, robotOf, visitOf } from '../../backend-cloudflare-workers/lib/visits.js';
import { COOKIE } from '../../backend-cloudflare-workers/lib/session.js';
import { adminView, botKind, facetLabel, isAiSource, jobStatus, megabytes, sourceLabel } from '../../frontend-vanilla-js/lib/admin-view.js';
import { createWorld, ENV as BASE } from './fake-supabase.mjs';

// 방문자 집계를 켠 설정. 시행일이 지난 것으로 둔다
const ENV = { ...BASE, VISITOR_COUNT_FROM: '2026-12-01' };

const ORIGIN = 'https://lens.example.org';
const BROWSER = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36', 'sec-fetch-dest': 'document', accept: 'text/html' };
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

const request = (path, headers = {}, method = 'GET') => new Request(ORIGIN + path, { method, headers: { ...BROWSER, ...headers } });
// 2026-12-16 수요일 10:30(한국 시간). 그 주의 월요일은 12-14 다
const NOW = Date.parse('2026-12-16T01:30:00Z');
const full = (path, headers, method) => {
  const made = request(path, headers, method);
  return visitOf(made, new URL(made.url), NOW, '2026-12-16');
};
// 경로와 유입 표시만 본다. 방문자 · 접속 환경은 아래에서 따로 본다
const judge = (path, headers, method) => {
  const visit = full(path, headers, method);
  return visit && visit.path ? { path: visit.path, source: visit.source } : null;
};
const seen = (day) => ({ cookie: `${SEEN_COOKIE}=${day}` });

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
  for (const agent of ['', 'Googlebot/2.1 (+http://www.google.com/bot.html)', 'curl/8.4.0', 'facebookexternalhit/1.1', 'Mozilla/5.0 HeadlessChrome/140.0', 'Slackbot-LinkExpanding 1.0', 'python-requests/2.32', 'Mozilla/5.0 (compatible; Yeti/1.1; +http://naver.me/spd)', 'GoogleOther', 'Mozilla/5.0 AppleWebKit/537.36 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)', 'Mozilla/5.0 (compatible; CensysInspect/1.1)']) {
    assert.equal(judge('/', { 'user-agent': agent }), null, agent);
  }
  // sec-fetch-dest 를 보내지 않는 브라우저는 accept 로 본다
  const old = new Request(`${ORIGIN}/`, { headers: { 'user-agent': BROWSER['user-agent'], accept: 'text/html,application/xhtml+xml' } });
  assert.equal(visitOf(old, new URL(old.url), NOW, '2026-12-16').source, 'direct');
  const script = new Request(`${ORIGIN}/`, { headers: { 'user-agent': BROWSER['user-agent'], accept: '*/*' } });
  assert.equal(visitOf(script, new URL(script.url)), null);
});

test('방문자: 쿠키에 적힌 마지막 날짜로 그날 · 그 주 · 그 달의 첫 방문을 가른다', () => {
  const visitor = (headers, path = '/') => full(path, headers).facets.filter((facet) => /^(visitor|gap):/.test(facet));
  // 처음 온 브라우저
  assert.deepEqual(visitor({}), ['visitor:day', 'visitor:week', 'visitor:month', 'visitor:new']);
  // 같은 날 다시 연 화면은 더하지 않는다
  assert.deepEqual(visitor(seen('2026-12-16')), []);
  // 어제(같은 주 · 같은 달)
  assert.deepEqual(visitor(seen('2026-12-15')), ['visitor:day', 'visitor:back', 'gap:1']);
  // 이번 주 월요일은 같은 주, 그 전날은 지난주
  assert.deepEqual(visitor(seen('2026-12-14')), ['visitor:day', 'visitor:back', 'gap:2-7']);
  assert.deepEqual(visitor(seen('2026-12-13')), ['visitor:day', 'visitor:back', 'gap:2-7', 'visitor:week']);
  assert.deepEqual(visitor(seen('2026-12-09')), ['visitor:day', 'visitor:back', 'gap:2-7', 'visitor:week']);
  assert.deepEqual(visitor(seen('2026-12-08')), ['visitor:day', 'visitor:back', 'gap:8-30', 'visitor:week']);
  // 지난달
  assert.deepEqual(visitor(seen('2026-11-30')), ['visitor:day', 'visitor:back', 'gap:8-30', 'visitor:week', 'visitor:month']);
  assert.deepEqual(visitor(seen('2026-11-15')), ['visitor:day', 'visitor:back', 'gap:31plus', 'visitor:week', 'visitor:month']);
  // 읽을 수 없는 값 · 앞날의 날짜는 처음 온 것으로 본다
  for (const bad of ['yesterday', '2026-12-17', '20261215', '']) assert.deepEqual(visitor(seen(bad)), ['visitor:day', 'visitor:week', 'visitor:month', 'visitor:new'], bad);
  // 쿠키 없이 사이트 안에서 넘어온 요청은 쿠키를 받지 않는 브라우저다. 화면마다 새 방문자로 세지 않는다
  assert.deepEqual(visitor({ referer: `${ORIGIN}/` }, '/try/'), []);
});

test('시행일 전에는 예전처럼 경로와 유입 표시만 세고 쿠키를 두지 않는다', async () => {
  const before = (since, headers = {}) => { const made = request('/', headers); return visitOf(made, new URL(made.url), NOW, since); };
  for (const since of ['2026-12-17', '', undefined, 'tomorrow', '2026-12-1']) {
    assert.deepEqual(before(since), { path: '/', source: 'direct', facets: null, cookie: null }, String(since));
    assert.equal(before(since, { 'user-agent': 'GPTBot/1.2' }), null);
    assert.equal(before(since, { cookie: `${SEEN_COOKIE}=${OPERATOR}` }).path, '/');
  }
  // 시행일 당일부터 센다
  assert.equal(before('2026-12-16').facets.includes('visitor:new'), true);
  const world = createWorld();
  const sent = [];
  const outbound = world.fetch;
  world.fetch = (input, init) => { if (String(input).includes('/rpc/')) sent.push(String(input).split('/').pop()); return outbound(input, init); };
  const response = await open(world, '/', {}, { ...ENV, VISITOR_COUNT_FROM: '2999-01-01' });
  assert.deepEqual(sent, ['web_count_visit']);
  assert.equal(response.headers.getSetCookie().length, 0);
  assert.equal(world.facets.size, 0);
  const owner = world.signIn('owner@example.com');
  world.user('owner@example.com').admin = true;
  const stats = await handle(new Request(`${ORIGIN}/api/admin/stats`, { headers: { cookie: `${COOKIE.access}=${owner.access_token}` } }), { ...ENV, VISITOR_COUNT_FROM: '2999-01-01' }, { fetch: world.fetch });
  assert.equal(stats.headers.getSetCookie().some((cookie) => cookie.startsWith(SEEN_COOKIE)), false);
});

test('방문자 쿠키: 날짜만 적고, 날이 바뀔 때만 다시 보낸다', () => {
  assert.equal(full('/').cookie, `${SEEN_COOKIE}=2026-12-16; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=34560000`);
  assert.equal(full('/', seen('2026-12-15')).cookie, `${SEEN_COOKIE}=2026-12-16; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=34560000`);
  assert.equal(full('/', seen('2026-12-16')).cookie, null);
  // 다른 쿠키와 섞여 와도 이 쿠키만 읽는다
  assert.equal(full('/', { cookie: `a11y-lens-lang=ko; ${SEEN_COOKIE}=2026-12-16; x=1` }).cookie, null);
  // 한국 날짜로 끊는다. 한국 시간 자정 직전과 직후
  const at = (iso) => { const made = request('/'); return visitOf(made, new URL(made.url), Date.parse(iso), '2026-12-01').cookie.split(';')[0]; };
  assert.equal(at('2026-12-16T14:59:59Z'), `${SEEN_COOKIE}=2026-12-16`);
  assert.equal(at('2026-12-16T15:00:00Z'), `${SEEN_COOKIE}=2026-12-17`);
});

test('추적 거부 신호를 보내는 브라우저에는 쿠키를 두지 않고 유입으로만 센다', () => {
  const gpc = full('/', { 'sec-gpc': '1' });
  assert.equal(gpc.cookie, null);
  assert.equal(gpc.facets.includes('visitor:untracked'), true);
  assert.equal(gpc.facets.some((facet) => /^visitor:(day|new|week|month)$/.test(facet)), false);
  const inside = full('/try/', { 'sec-gpc': '1', referer: `${ORIGIN}/` });
  assert.deepEqual([inside.cookie, inside.facets], [null, ['hour:10']]);
});

test('접속 환경은 이름만 고르고, 방문자 한 사람에 하루 한 번만 더한다', () => {
  const first = full('/', { 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8', 'cf-ipcountry': 'kr' });
  assert.deepEqual(first.facets, ['hour:10', 'visitor:day', 'visitor:week', 'visitor:month', 'visitor:new', 'device:desktop', 'browser:Chrome', 'os:Windows', 'country:KR', 'lang:ko']);
  assert.deepEqual(full('/', seen('2026-12-16')).facets, ['hour:10']);
  // 머리글이 없거나 꼴이 다르면 이름을 남기지 않는다
  const bare = full('/', { 'accept-language': '*', 'cf-ipcountry': 'Korea' });
  assert.deepEqual(bare.facets.slice(-2), ['country:ZZ', 'lang:other']);
  // DB 가 받는 꼴(갈래:짧은 영문 · 숫자)과 개수(12개)를 넘지 않는다
  for (const visit of [first, bare, full('/', seen('2026-11-01'))]) {
    assert.equal(visit.facets.length <= 12, true);
    for (const facet of visit.facets) assert.match(facet, /^(visitor|gap|country|device|browser|os|lang|hour):[A-Za-z0-9._-]{1,32}$/);
  }
  const agent = (text) => Object.values(agentOf(text)).join(' ');
  assert.equal(agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1'), 'iOS mobile Safari');
  assert.equal(agent('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Mobile Safari/537.36'), 'Android mobile Chrome');
  assert.equal(agent('Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'), 'Android tablet Chrome');
  assert.equal(agent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'), 'macOS desktop Safari');
  assert.equal(agent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'), 'Windows desktop Edge');
  assert.equal(agent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Whale/4.33.0 Safari/537.36'), 'Windows desktop Whale');
  assert.equal(agent('Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36'), 'Android mobile Samsung');
  assert.equal(agent('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'), 'Linux desktop Firefox');
  assert.equal(agent('SomethingElse/1.0'), 'other desktop other');
});

test('로봇은 화면 조회로 세지 않고 이름별로 따로 센다', () => {
  const robot = (agent, headers = {}) => full('/', { 'user-agent': agent, ...headers });
  assert.deepEqual(robot('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot', { accept: '*/*', 'sec-fetch-dest': '' }), { path: null, source: null, facets: ['bot:GPTBot'], cookie: null });
  assert.equal(robotOf('Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)'), 'ClaudeBot');
  assert.equal(robotOf('Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)'), 'PerplexityBot');
  assert.equal(robotOf('Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X) Chrome/158.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), 'Googlebot');
  assert.equal(robotOf('Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'), 'bingbot');
  assert.equal(robotOf('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot-Extended/0.1)'), 'Applebot-Extended');
  assert.equal(robotOf('Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)'), 'other');
  assert.equal(robotOf(''), 'other');
  assert.equal(robotOf(BROWSER['user-agent']), null);
  // 세는 화면이 아니면 로봇도 세지 않는다
  const asset = request('/site.css', { 'user-agent': 'GPTBot/1.2' });
  assert.equal(visitOf(asset, new URL(asset.url), NOW, '2026-12-16'), null);
});

test('운영 현황을 연 브라우저의 조회는 방문에 섞지 않는다', async () => {
  assert.deepEqual(full('/try/', { cookie: `${SEEN_COOKIE}=${OPERATOR}` }), { path: null, source: null, facets: ['internal:view'], cookie: null });
  const world = createWorld();
  const owner = world.signIn('owner@example.com');
  world.user('owner@example.com').admin = true;
  const stats = await handle(new Request(`${ORIGIN}/api/admin/stats`, { headers: { cookie: `${COOKIE.access}=${owner.access_token}` } }), ENV, { fetch: world.fetch });
  assert.equal(stats.headers.getSetCookie().some((cookie) => cookie.startsWith(`${SEEN_COOKIE}=${OPERATOR}; Path=/; Secure; HttpOnly`)), true);
  // 운영자가 아니면 표시를 주지 않는다
  const member = world.signIn('member@example.com');
  const denied = await handle(new Request(`${ORIGIN}/api/admin/stats`, { headers: { cookie: `${COOKIE.access}=${member.access_token}` } }), ENV, { fetch: world.fetch });
  assert.equal(denied.headers.getSetCookie().some((cookie) => cookie.startsWith(SEEN_COOKIE)), false);
  await open(world, '/', { cookie: `${SEEN_COOKIE}=${OPERATOR}` });
  assert.deepEqual(world.visits, []);
  assert.equal(world.facets.get('internal:view'), 1);
});

test('세는 화면 목록이 wrangler 설정 · 빌드한 화면과 같다', async () => {
  const wrangler = await read('backend-cloudflare-workers/wrangler.jsonc');
  const first = JSON.parse(/"run_worker_first": (\[[^\]]*\])/.exec(wrangler)[1]);
  // 세지 않는 운영 현황과 옛 언어별 주소도 Worker 가 먼저 받는다. 고른 언어의 화면으로 내보내거나 옮기려는 것이다
  assert.deepEqual(first, ['/api/*', ...PAGES, '/admin/', '/en/*', '/ko/*']);
  // 운영 화면은 세지 않고, 그 밖에 메뉴가 붙는 화면은 빠짐없이 센다
  const { readdir } = await import('node:fs/promises');
  const dist = new URL('../../dist/site-account/', import.meta.url);
  const built = (await readdir(dist, { recursive: true })).map((file) => file.split('\\').join('/')).filter((file) => /^([a-z-]+\/)?index\.html$/.test(file) && !file.startsWith('en/')).map((file) => `/${file.slice(0, -'index.html'.length)}`);
  assert.deepEqual([...PAGES, '/admin/'].sort(), built.sort());
});

test('화면을 열면 한 번 세고, 집계에는 경로 · 유입 표시 · 그날의 합계 이름만 간다', async () => {
  const world = createWorld();
  const sent = [];
  const outbound = world.fetch;
  world.fetch = (input, init) => {
    if (String(input).includes('web_count_vi')) sent.push({ url: String(input), body: JSON.parse(init.body), headers: init.headers });
    return outbound(input, init);
  };
  const tokens = world.signIn();
  const response = await open(world, '/try/?from=resume&q=secret', { referer: 'https://ref.example.com/x', cookie: `${COOKIE.access}=${tokens.access_token}`, 'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '203.0.113.9', 'cf-ipcountry': 'KR', 'accept-language': 'ko' });
  assert.equal(response.status, 200);
  assert.deepEqual(world.visits, [{ path: '/try/', source: 'resume', hits: 1 }]);
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(sent[0].body).sort(), ['p_facets', 'p_path', 'p_source']);
  assert.deepEqual([sent[0].body.p_path, sent[0].body.p_source], ['/try/', 'resume']);
  assert.deepEqual(sent[0].body.p_facets.slice(1), ['visitor:day', 'visitor:week', 'visitor:month', 'visitor:new', 'device:desktop', 'browser:Chrome', 'os:Windows', 'country:KR', 'lang:ko']);
  // IP · 브라우저 정보 원문 · 검사한 주소 · 로그인 토큰은 DB 로 가지 않는다
  const wire = JSON.stringify(sent[0].body);
  for (const secret of ['203.0.113.9', 'Mozilla', 'secret', 'ref.example.com', tokens.access_token]) assert.equal(wire.includes(secret), false, secret);
  // 로그인한 사람의 화면도 공개 키로만 센다. 누구의 방문인지 DB 가 알 수 없다
  assert.equal(sent[0].headers.authorization, `Bearer ${ENV.SUPABASE_PUBLISHABLE_KEY}`);
  assert.deepEqual(Object.keys(sent[0].headers).sort(), ['apikey', 'authorization', 'content-type']);
  // 첫 화면의 응답이 마지막으로 온 날짜를 적어 보내고, 중간 저장소가 그 응답을 나눠 쓰지 못하게 한다
  const cookie = response.headers.getSetCookie().find((each) => each.startsWith(SEEN_COOKIE));
  assert.match(cookie, new RegExp(`^${SEEN_COOKIE}=\\d{4}-\\d{2}-\\d{2}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=34560000$`));
  assert.equal(response.headers.get('cache-control'), 'private, no-cache');
  // 그 쿠키를 들고 연 다음 화면은 방문자를 다시 세지 않고 쿠키도 다시 보내지 않는다
  const again = await open(world, '/guide/', { referer: `${ORIGIN}/try/`, cookie: cookie.split(';')[0] });
  assert.equal(again.headers.getSetCookie().some((each) => each.startsWith(SEEN_COOKIE)), false);
  await open(world, '/try/?from=resume', { cookie: cookie.split(';')[0] });
  assert.deepEqual(world.visits, [{ path: '/try/', source: 'resume', hits: 2 }, { path: '/guide/', source: 'internal', hits: 1 }]);
  assert.equal(world.facets.get('visitor:day'), 1);
  assert.equal(world.facets.get('country:KR'), 1);
});

test('새 DB 함수가 없으면 예전 함수로 조회만 센다', async () => {
  const world = createWorld();
  world.legacy = true;
  const response = await open(world, '/try/?from=resume');
  assert.equal(response.status, 200);
  assert.deepEqual(world.visits, [{ path: '/try/', source: 'resume', hits: 1 }]);
  assert.equal(world.facets.size, 0);
  // 로봇은 조회가 아니므로 예전 함수로 넘기지 않는다
  await open(world, '/', { 'user-agent': 'GPTBot/1.2' });
  assert.deepEqual(world.visits, [{ path: '/try/', source: 'resume', hits: 1 }]);
  // 운영 수치는 앞의 것만 나간다
  const owner = world.signIn('owner@example.com');
  world.user('owner@example.com').admin = true;
  const stats = await handle(new Request(`${ORIGIN}/api/admin/stats`, { headers: { cookie: `${COOKIE.access}=${owner.access_token}` } }), ENV, { fetch: world.fetch });
  const body = (await stats.json()).stats;
  assert.equal(body.views, 1);
  assert.equal('visitors' in body, false);
});

test('자산 · 로봇 · 로그인을 끈 배포는 세지 않고, 집계가 실패해도 화면은 열린다', async () => {
  const world = createWorld();
  await open(world, '/site.css', { 'sec-fetch-dest': 'style' });
  await open(world, '/', { 'user-agent': 'Googlebot/2.1' });
  await open(world, '/', {}, { SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '' });
  assert.deepEqual(world.visits, []);
  assert.deepEqual([...world.facets], [['bot:Googlebot', 1]]);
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
  // 방문자 수와 접속 환경도 함께 나간다. 쿠키 없이 사이트 안에서 넘어온 둘째 화면은 방문자로 세지 않는다
  assert.deepEqual([body.visitors, body.visitorsNew, body.visitorsBack], [1, 1, 0]);
  assert.deepEqual(body.facets.device, [{ key: 'desktop', hits: 1 }]);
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
  // 방문자 수를 받지 못한 DB(web-visitors.sql 미적용)에서는 방문자 칸이 비고 안내가 나온다
  assert.deepEqual([view.visitors, view.features, view.countries], [[], [], []]);
  assert.match(view.visitorNote, /web-visitors\.sql/);
  assert.deepEqual(view.days.map((day) => [day.visitors, day.fresh]), [['집계 전', '집계 전'], ['집계 전', '집계 전']]);
  assert.equal(view.weeks[0].visitors, '집계 전');
  // 기간 누계와 지금 보관 중은 묶음을 가르고 단위를 값에 붙인다
  assert.deepEqual(view.figures.map(([, value]) => value), ['20회', '40회', '1계정', '6회', '2회']);
  assert.deepEqual(view.kept.map(([, value]) => value), ['3계정', '2건', '1건', '1.5MB']);
  assert.deepEqual([view.today[0][1], view.jobAlert, view.sourcesTotal], ['집계 전', '', '최근 30일 · 합계 20회']);
  // 방문자 수 · 접속 환경 · 로봇 · AI 유입
  const rich = adminView({ days: 30, views: 40, entries: 20, visitorsSince: '2026-11-30', visitors: 12, visitorsToday: 4, visitorsWeek: 9, visitorsMonth: 11, visitorsNew: 8, visitorsBack: 4, untracked: 1, internalViews: 6,
    byDay: [{ day: '2026-11-29', views: 10, entries: 5 }, { day: '2026-11-30', views: 30, entries: 15 }], visitorsByDay: [{ day: '2026-11-30', visitors: 12, fresh: 8 }],
    byWeek: [{ week: '2026-11-23', views: 10, entries: 5, signups: 0, scans: 0, files: 0 }, { week: '2026-11-30', views: 30, entries: 15, signups: 0, scans: 0, files: 0 }], visitorsByWeek: [{ week: '2026-11-30', visitors: 9 }],
    bySource: [{ source: 'ref:chatgpt.com', hits: 3 }, { source: 'ref:www.perplexity.ai', hits: 2 }, { source: 'ref:www.google.com', hits: 9 }, { source: 'ref:notchatgpt.com', hits: 1 }],
    facets: { country: [{ key: 'KR', hits: 9 }, { key: 'ZZ', hits: 3 }], device: [{ key: 'desktop', hits: 3 }, { key: 'mobile', hits: 1 }], hour: [{ key: '21', hits: 5 }, { key: '09', hits: 5 }], gap: [{ key: '2-7', hits: 4 }], lang: [{ key: 'ko', hits: 2 }],
      bot: [{ key: 'Googlebot', hits: 7 }, { key: 'GPTBot', hits: 2 }, { key: 'ClaudeBot', hits: 1 }, { key: 'kakaotalk-scrap', hits: 1 }, { key: 'other', hits: 4 }] },
    providers: [{ key: 'github', hits: 2 }], activeAccounts: 1, shares: 2, apiKeys: 1, apiCalls: 30, watches: 3 });
  assert.deepEqual(rich.visitors.map(([, value]) => value), ['4', '9', '11', '8', '4', '2.5', '1', '6']);
  assert.match(rich.visitorNote, /^방문자는 2026-11-30부터 셉니다\. 그 전의 화면 조회와 유입은 아래 표에 그대로 나오고/);
  // 집계를 시작하기 전의 날은 0 이 아니라 ‘집계 전’이다
  assert.deepEqual(rich.days.map((day) => [day.label, day.visitors, day.fresh]), [['2026-11-30', '12', '8'], ['2026-11-29', '집계 전', '집계 전']]);
  assert.deepEqual(rich.weeks.map((week) => week.visitors), ['9', '집계 전']);
  // 오늘 요약은 오늘 날짜의 줄에서 읽고, 방문자를 센 날이 한 주에 못 미치면 며칠을 셌는지 적는다
  const todayView = adminView({ days: 30, today: '2026-11-30', visitorsSince: '2026-11-30', visitorsToday: 4, visitorsWeek: 9, byDay: [{ day: '2026-11-29', views: 10, entries: 5 }, { day: '2026-11-30', views: 30, entries: 15 }], jobs: [{ name: 'web-retention', active: true, last: '2026-11-29T18:17:00Z', status: 'failed' }] });
  assert.deepEqual(todayView.today, [['오늘 방문자 · 브라우저 기준', '4명'], ['오늘 유입', '15회'], ['오늘 화면 조회', '30회'], ['이번 주 방문자 · 집계 1일', '9명']]);
  assert.equal(todayView.jobAlert, '보관 작업 1건 실패 · 마지막 실행 11. 30. 03:17');
  assert.equal(rich.countriesTotal, '2026-11-30부터 집계 · 합계 12건 · 알 수 없음 포함');
  assert.deepEqual(rich.countries, [{ label: '대한민국 (KR)', hits: '9', share: '75.0%' }, { label: '알 수 없음', hits: '3', share: '25.0%' }]);
  assert.deepEqual(rich.devices.map((item) => item.label), ['컴퓨터', '휴대폰']);
  assert.deepEqual(rich.hours.map((item) => item.label), ['09시', '21시']);
  assert.deepEqual(rich.gaps, [{ label: '2~7일 만에', hits: '4', share: '100.0%' }]);
  assert.deepEqual(rich.languages[0].label, '한국어 (ko)');
  assert.deepEqual(rich.bots.map((item) => [item.label, item.kind]), [['Googlebot', '검색'], ['GPTBot', 'AI'], ['ClaudeBot', 'AI'], ['kakaotalk-scrap', '링크 미리보기'], ['이름을 모르는 로봇', '그 밖']]);
  assert.equal(rich.aiBotHits, '3');
  assert.deepEqual(rich.aiSources.map((item) => item.label), ['chatgpt.com의 링크', 'www.perplexity.ai의 링크']);
  assert.deepEqual([isAiSource('ref:claude.ai'), isAiSource('ref:evil-claude.ai'), isAiSource('claude.ai'), isAiSource('direct')], [true, false, false, false]);
  assert.deepEqual(rich.features.map((item) => item.hits), ['1', '2', '1', '30', '3']);
  assert.equal(facetLabel('browser', 'other'), '그 밖');
  assert.equal(botKind('Yeti'), '검색');
  // 유입이 없으면 0 으로 나누지 않는다. 빠진 값은 0 으로 읽는다
  const empty = adminView({ days: 30 });
  assert.equal(empty.note, '유입이 생기면 가입 비율을 함께 보여 줍니다.');
  assert.deepEqual(empty.days, []);
  assert.equal(empty.figures[0][1], '0회');
});

test('처리방침과 사용 안내가 방문 집계의 항목과 보관 기간을 적는다', async () => {
  const privacy = await read('frontend-vanilla-js/privacy/index.html');
  assert.match(privacy, /화면을 연 횟수를 날짜, 화면 경로, 유입 표시/);
  assert.match(privacy, /화면 조회 집계와 날짜별 검사 건수\(누구의 검사인지는 남기지 않는 합계\)는 400일이 지나면 삭제합니다/);
  const sql = await read('backend-cloudflare-workers/supabase/web-admin.sql');
  assert.match(sql, /v\.day < \(now\(\) at time zone 'Asia\/Seoul'\)::date - 400/);
  assert.match(sql, /c\.day < \(now\(\) at time zone 'Asia\/Seoul'\)::date - 400/);
  // 방문자 집계: 시행일이 처리방침과 설정에서 같고, 쿠키의 이름 · 기간 · 내용과 보관 기간을 적는다
  const since = /"VISITOR_COUNT_FROM": "(\d{4})-(\d{2})-(\d{2})"/.exec(await read('backend-cloudflare-workers/wrangler.jsonc'));
  const day = `${Number(since[1])}년 ${Number(since[2])}월 ${Number(since[3])}일`;
  assert.equal(privacy.split(`${day}부터는`).length, 3);
  assert.match(privacy, new RegExp(`${day} 방문자 수 · 접속 환경 · 로봇 집계와 방문 날짜 쿠키 추가`));
  assert.match(privacy, /마지막으로 온 날짜만 적은 쿠키\(<code>a11y-lens-seen<\/code>\)/);
  assert.match(privacy, /마지막으로 온 날짜만 적는 쿠키\(<code>a11y-lens-seen<\/code>, 400일\)/);
  assert.match(privacy, /방문자 수와 접속 환경의 날짜별 합계도 400일이 지나면 삭제합니다/);
  assert.match(await read('backend-cloudflare-workers/supabase/web-visitors.sql'), /f\.day < \(now\(\) at time zone 'Asia\/Seoul'\)::date - 400/);
  assert.match(await read('frontend-vanilla-js/guide/index.html'), /방문 분석\(Google Analytics\)은 동의한 브라우저에서만 불러오며/);
});
