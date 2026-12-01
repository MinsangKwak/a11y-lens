'use strict';
// worker-extras.test.mjs — 사이트맵 · 공유 링크 · 배지 · API 키 · 재검사 목록의 서버 경계.
// 바깥으로 나가는 요청은 전부 가짜가 받는다(fake-supabase.mjs). 한도마다 바로 아래와 바로 위를 한 쌍 둔다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { API, CONSENT_VERSION, SHARE, SHARE_CONSENT_VERSION, SITEMAP, WATCHES } from '../../../backend-cloudflare-workers/lib/plans.js';
import { handle } from '../../../backend-cloudflare-workers/index.js';
import { SHARE_MAX_ITEMS } from '../../../frontend-vanilla-js/lib/share-shape.js';
import { createWorld, ENV, html } from './fake-supabase.mjs';

const ORIGIN = 'https://lens.example.org';
const cookieOf = (tokens) => `__Host-al-at=${tokens.access_token}; __Host-al-rt=${tokens.refresh_token}`;
const call = (world, path, { method = 'GET', body, cookie, headers = {} } = {}) => handle(new Request(ORIGIN + path, {
  method, headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
}), ENV, { fetch: world.fetch });
const post = (world, path, body, options = {}) => call(world, path, { method: 'POST', body, ...options });
const xml = (body) => html(body, 'application/xml');

const report = (extra = {}) => ({
  tool: 'a11y-lens', source: '시안 화면.html', scannedAt: '2026-11-30T01:00:00.000Z', status: 'complete',
  scope: { contrast: true, axe: true }, checks: { contrast: true, axe: true }, options: { contrast: { minNormal: 4.5, minLarge: 3 } },
  scanned: 10, errors: [],
  findings: [{ verdict: 'fail', selector: '#start > span', text: '고객 이름 홍길동', fg: '#999999', bg: '#ffffff', required: 4.5, ratio: 2.85 }],
  axe: { rules: { tested: 60, passed: 59, violated: 1 }, issues: [{ rule: 'label', verdict: 'fail', impact: 'serious', selector: 'input[value="비밀-입력값"]', html: '<input value="비밀-입력값">', reason: '원문 사유' }], review: [] },
  ...extra,
});

const signedIn = async (world, email) => {
  const cookie = cookieOf(world.signIn(email));
  assert.equal((await post(world, '/api/consent', { version: CONSENT_VERSION }, { cookie })).status, 200);
  return cookie;
};

// ── 사이트맵 ────────────────────────────────────────────────────────────────
test('사이트맵은 로그인 · 동의한 계정에만 읽어 주고, 같은 사이트의 주소만 한도 없이 돌려준다', async () => {
  const world = createWorld();
  world.pages.set('https://site.example.com/sitemap.xml', xml(`<?xml version="1.0"?><urlset>
    <url><loc>https://site.example.com/</loc></url>
    <url><loc> https://site.example.com/a?x=1&amp;y=2 </loc></url>
    <url><loc>https://site.example.com/a?x=1&amp;y=2</loc></url>
    <url><loc>https://other.example.com/steal</loc></url>
    <url><loc>http://127.0.0.1/admin</loc></url>
  </urlset>`));
  assert.equal((await post(world, '/api/sitemap', { url: 'https://site.example.com/' })).status, 401);
  const cookie = cookieOf(world.signIn());
  assert.equal((await (await post(world, '/api/sitemap', { url: 'https://site.example.com/' }, { cookie })).json()).error, 'consent');
  await post(world, '/api/consent', { version: CONSENT_VERSION }, { cookie });
  assert.equal((await (await post(world, '/api/sitemap', { url: 'http://127.0.0.1/sitemap.xml' }, { cookie })).json()).error, 'blocked');

  const got = await (await post(world, '/api/sitemap', { url: 'https://site.example.com/some/page' }, { cookie })).json();
  assert.deepEqual(got.pages, ['https://site.example.com/', 'https://site.example.com/a?x=1&y=2'], '다른 사이트 · 내부 주소 · 겹친 줄은 버린다');
  assert.equal(got.total, 2);
  assert.equal(got.max, SITEMAP.pages);
  assert.equal(world.user('tester@example.com').used, 0, '사이트맵을 읽는 것은 사용량을 쓰지 않는다');
  assert.equal(world.scans().length, 0, '기록도 남기지 않는다');
});

test('사이트맵: 색인 · 빈 파일 · 다른 형식은 이유를 구분해 거절하고, 목록은 정한 수까지만 싣는다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  const reason = async (url) => (await (await post(world, '/api/sitemap', { url }, { cookie })).json()).reason;
  world.pages.set('https://site.example.com/index.xml', xml('<sitemapindex><sitemap><loc>https://site.example.com/a.xml</loc></sitemap></sitemapindex>'));
  world.pages.set('https://site.example.com/empty.xml', xml('<urlset></urlset>'));
  world.pages.set('https://site.example.com/page.xml', html('<p>문서</p>'));
  assert.equal(await reason('https://site.example.com/index.xml'), 'sitemap-index');
  assert.equal(await reason('https://site.example.com/empty.xml'), 'sitemap-empty');
  assert.equal(await reason('https://site.example.com/page.xml'), 'sitemap-type');
  const many = (n) => xml('<urlset>' + Array.from({ length: n }, (_, i) => `<url><loc>https://site.example.com/p${i}</loc></url>`).join('') + '</urlset>');
  world.pages.set('https://site.example.com/at.xml', many(SITEMAP.listed));
  world.pages.set('https://site.example.com/over.xml', many(SITEMAP.listed + 1));
  const at = await (await post(world, '/api/sitemap', { url: 'https://site.example.com/at.xml' }, { cookie })).json();
  const over = await (await post(world, '/api/sitemap', { url: 'https://site.example.com/over.xml' }, { cookie })).json();
  assert.equal(at.pages.length, SITEMAP.listed);
  assert.equal(over.pages.length, SITEMAP.listed, '넘는 줄은 싣지 않는다');
  assert.equal(over.total, SITEMAP.listed + 1, '전체 수는 그대로 알린다');
});

test('사이트맵: 오늘 한도를 다 쓴 계정에는 읽어 주지 않는다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  world.pages.set('https://site.example.com/sitemap.xml', xml('<urlset><url><loc>https://site.example.com/</loc></url></urlset>'));
  world.user('tester@example.com').used = 4;
  assert.equal((await (await post(world, '/api/sitemap', { url: 'https://site.example.com/' }, { cookie })).json()).left, 1, '마지막 한 번이 남았으면 읽어 준다');
  world.user('tester@example.com').used = 5;
  const blocked = await post(world, '/api/sitemap', { url: 'https://site.example.com/' }, { cookie });
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).error, 'quota');
});

// ── 공유 링크 ───────────────────────────────────────────────────────────────
test('공유 링크는 공유 동의를 따로 받고, 글귀 · 마크업 · 속성값을 빼고 남기며, 값은 한 번만 내준다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  const make = (body) => post(world, '/api/shares/create', body, { cookie });
  assert.equal((await post(world, '/api/shares/create', { report: report(), score: 70, days: 7 })).status, 401);
  assert.equal((await (await make({ report: report(), score: 70, days: 7 })).json()).error, 'consent', '주소 검사 동의는 공유 동의가 아니다');
  assert.equal((await post(world, '/api/consent', { version: 'share-old' }, { cookie })).status, 409);
  assert.equal((await post(world, '/api/consent', { version: SHARE_CONSENT_VERSION }, { cookie })).status, 200);
  assert.equal((await make({ report: report(), score: 70, days: 2 })).status, 400, '고를 수 없는 기간');
  assert.equal((await make({ report: { nope: true }, score: 70, days: 7 })).status, 400, '검사 결과가 아닌 값');

  const made = await (await make({ report: report(), score: 70, days: 7 })).json();
  assert.match(made.token, /^[A-Za-z0-9_-]{43}$/);
  const stored = JSON.stringify(world.user('tester@example.com').shares);
  for (const secret of ['홍길동', '비밀-입력값', '원문 사유', made.token]) assert.equal(stored.includes(secret), false, `${secret} 은 서버에 남지 않는다`);
  assert.match(stored, /"selector":"input\[속성\]"/, '속성값이 든 선택자는 자리만 남긴다');

  const list = await (await call(world, '/api/shares', { cookie })).json();
  assert.deepEqual(Object.keys(list.shares[0]).sort(), ['created_at', 'expires_at', 'id', 'score', 'title']);
  assert.equal(list.shares[0].title, '시안 화면.html');

  // 로그인하지 않은 사람이 값으로 읽는다
  const read = await call(world, `/api/share?t=${made.token}`);
  assert.equal(read.status, 200);
  const body = await read.json();
  assert.equal(body.score, 70);
  assert.equal(body.report.findings[0].selector, '#start > span');
  assert.equal('text' in body.report.findings[0], false);
  assert.equal((await call(world, `/api/share?t=${made.token.slice(0, -1)}x`)).status, 404, '한 글자만 달라도 없는 링크다');
  assert.equal((await call(world, '/api/share?t=short')).status, 400, '값의 꼴이 아니면 찾아보지 않는다');

  // 남은 못 지우고, 주인이 지우면 바로 열리지 않는다
  const other = await signedIn(world, 'other@example.com');
  await post(world, '/api/shares/delete', {}, { cookie: other });
  assert.equal((await call(world, `/api/share?t=${made.token}`)).status, 200);
  assert.equal((await post(world, '/api/shares/delete', { id: 'nope' }, { cookie })).status, 400);
  assert.equal((await post(world, '/api/shares/delete', { id: made.id }, { cookie })).status, 200);
  assert.equal((await call(world, `/api/share?t=${made.token}`)).status, 404);
});

test('공유 링크: 5개까지 만들고 6번째는 막으며, 기간이 지나면 열리지 않고 자리를 비운다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  await post(world, '/api/consent', { version: SHARE_CONSENT_VERSION }, { cookie });
  const made = [];
  for (let i = 0; i < SHARE.active; i += 1) made.push(await (await post(world, '/api/shares/create', { report: report(), score: 90, days: i === 0 ? 1 : 30 }, { cookie })).json());
  assert.equal(made.every((m) => m.ok), true, '5번째까지는 만든다');
  const sixth = await post(world, '/api/shares/create', { report: report(), score: 90, days: 30 }, { cookie });
  assert.equal(sixth.status, 429);
  assert.equal((await sixth.json()).error, 'limit');

  const start = Date.now();
  world.now = () => start + 86400000 - 60000;
  assert.equal((await call(world, `/api/share?t=${made[0].token}`)).status, 200, '하루가 되기 직전에는 열린다');
  world.now = () => start + 86400000 + 60000;
  assert.equal((await call(world, `/api/share?t=${made[0].token}`)).status, 404, '하루가 지나면 열리지 않는다');
  assert.equal((await call(world, `/api/share?t=${made[1].token}`)).status, 200, '30일짜리는 그대로다');
  assert.equal((await post(world, '/api/shares/create', { report: report(), score: 90, days: 30 }, { cookie })).status, 200, '지난 링크의 자리에 새로 만든다');
});

test('공유 링크: 목록은 정한 수까지만 싣고 건수는 원래 값으로 남기며, 너무 큰 결과는 받지 않는다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  await post(world, '/api/consent', { version: SHARE_CONSENT_VERSION }, { cookie });
  const finding = (i) => ({ verdict: 'fail', selector: `#item-${i}`, fg: '#999999', bg: '#ffffff', required: 4.5, ratio: 2.85 });
  const big = report({ findings: Array.from({ length: SHARE_MAX_ITEMS + 1 }, (_, i) => finding(i)) });
  const made = await (await post(world, '/api/shares/create', { report: big, score: 10, days: 7 }, { cookie })).json();
  const shared = (await (await call(world, `/api/share?t=${made.token}`)).json()).report;
  assert.equal(shared.findings.length, SHARE_MAX_ITEMS);
  assert.equal(shared.counts.fail, SHARE_MAX_ITEMS + 1, '잘린 목록이 전부인 것처럼 보이지 않게 건수는 남긴다');
  // 선택자가 길어 60KB 를 넘는 결과
  const long = report({ findings: Array.from({ length: SHARE_MAX_ITEMS }, (_, i) => ({ ...finding(i), selector: '#' + 'a'.repeat(290) + i })) });
  const refused = await post(world, '/api/shares/create', { report: long, score: 10, days: 7 }, { cookie });
  assert.equal(refused.status, 413);
  assert.equal((await refused.json()).error, 'size');
});

test('배지는 줄 번호로 점수만 그리고, 없는 번호와 지난 링크에는 점수 없는 그림으로 답한다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  await post(world, '/api/consent', { version: SHARE_CONSENT_VERSION }, { cookie });
  const made = await (await post(world, '/api/shares/create', { report: report(), score: 90, days: 1 }, { cookie })).json();
  const badge = await call(world, `/api/share/badge?id=${made.id}`);
  assert.equal(badge.status, 200);
  assert.match(badge.headers.get('content-type'), /^image\/svg\+xml/);
  assert.equal(badge.headers.get('x-content-type-options'), 'nosniff');
  const svg = await badge.text();
  assert.match(svg, /aria-label="a11y-lens 자동 검사 90점"/);
  assert.equal(svg.includes(made.token), false);
  assert.equal(/<script|onload=|href=/i.test(svg), false);
  for (const id of ['00000000-0000-4000-8000-000000000000', 'nope', made.token]) {
    assert.match(await (await call(world, `/api/share/badge?id=${id}`)).text(), /점수 없음/, id);
  }
  const start = Date.now();
  world.now = () => start + 86400000 + 60000;
  assert.match(await (await call(world, `/api/share/badge?id=${made.id}`)).text(), /점수 없음/, '지난 링크');
});

// ── API 키 ──────────────────────────────────────────────────────────────────
test('API 키는 한 번만 보여 주고 지문만 남기며, 2개까지 만들고 3번째는 막는다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  assert.equal((await post(world, '/api/keys/create', { name: '키' })).status, 401);
  assert.equal((await post(world, '/api/keys/create', { name: '   ' }, { cookie })).status, 400);
  const first = await (await post(world, '/api/keys/create', { name: '  배포 스크립트\u0000 ' }, { cookie })).json();
  assert.match(first.key, /^al_[A-Za-z0-9_-]{43}$/);
  const stored = JSON.stringify(world.user('tester@example.com').keys);
  assert.equal(stored.includes(first.key), false, '키의 값은 서버에 남지 않는다');
  const second = await post(world, '/api/keys/create', { name: '둘째' }, { cookie });
  assert.equal(second.status, 200, `${API.keys}번째까지는 만든다`);
  const third = await post(world, '/api/keys/create', { name: '셋째' }, { cookie });
  assert.equal(third.status, 429);

  const list = await (await call(world, '/api/keys', { cookie })).json();
  assert.equal(list.daily, API.dailyCalls);
  const mine = list.keys.find((k) => k.id === first.id);
  assert.equal(mine.name, '배포 스크립트', '제어 문자와 앞뒤 공백은 뗀다');
  assert.equal(mine.prefix, first.key.slice(0, 9));
  assert.equal(JSON.stringify(list).includes(first.key), false, '목록에도 값은 없다');

  // 끄면 자리가 비고, 끈 키는 거절한다
  const other = await signedIn(world, 'other@example.com');
  await post(world, '/api/keys/revoke', { id: first.id }, { cookie: other });
  const auth = { headers: { authorization: `Bearer ${first.key}` } };
  assert.equal((await call(world, '/api/v1/usage', auth)).status, 200, '남은 내 키를 끄지 못한다');
  assert.equal((await post(world, '/api/keys/revoke', { id: 'nope' }, { cookie })).status, 400);
  assert.equal((await post(world, '/api/keys/revoke', { id: first.id }, { cookie })).status, 200);
  const refused = await call(world, '/api/v1/usage', auth);
  assert.equal(refused.status, 401);
  assert.equal((await refused.json()).error, 'key');
  assert.equal((await post(world, '/api/keys/create', { name: '새 키' }, { cookie })).status, 200);
});

test('키로 부르는 API: 쿠키로는 답하지 않고, 키 주인의 기록만 주며, 하루 100번째까지 받고 101번째는 막는다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  world.pages.set('https://site.example.com/notice?token=secret', html('<p>문서</p>'));
  const scan = (await post(world, '/api/scan-url', { url: 'https://site.example.com/notice?token=secret' }, { cookie })).headers.get('x-scan-id');
  await post(world, '/api/scan-finish', { scan, summary: { scanned: 12, fail: 3, score: 75 } }, { cookie });
  const other = await signedIn(world, 'other@example.com');
  const theirs = await (await post(world, '/api/keys/create', { name: '남의 키' }, { cookie: other })).json();
  const { key } = await (await post(world, '/api/keys/create', { name: '내 키' }, { cookie })).json();
  const withKey = (path, value = key) => call(world, path, { headers: { authorization: `Bearer ${value}` } });

  assert.equal((await call(world, '/api/v1/scans', { cookie })).status, 401, '로그인 쿠키만으로는 답하지 않는다');
  assert.equal((await withKey('/api/v1/scans', 'al_' + 'x'.repeat(43))).status, 401);
  assert.equal((await withKey('/api/v1/scans', key.slice(0, -1))).status, 401);
  assert.equal((await call(world, '/api/v1/usage', { method: 'POST', body: {}, headers: { authorization: `Bearer ${key}` } })).status, 404, '키로는 읽기만 한다. 쓰는 길이 없다');

  const mine = await (await withKey('/api/v1/scans')).json();
  assert.deepEqual(mine.scans.map((s) => s.host + s.path), ['site.example.com/notice']);
  assert.equal(mine.scans[0].summary.score, 75);
  assert.equal(JSON.stringify(mine).includes('secret'), false, '질의 문자열은 기록에 없다');
  assert.deepEqual((await (await withKey('/api/v1/scans', theirs.key)).json()).scans, [], '남의 키로는 내 기록이 보이지 않는다');
  assert.deepEqual(mine.usage, { used: 1, daily: API.dailyCalls });

  // 명암비: 화면 검사와 같은 값. 4.5 바로 아래(#777777)와 바로 위(#767676)
  const ratio = async (fg) => (await withKey(`/api/v1/contrast?fg=${encodeURIComponent(fg)}&bg=%23ffffff`)).json();
  const below = await ratio('#777777');
  const above = await ratio('#767676');
  assert.equal(below.ratio, 4.47);
  assert.equal(below.aa.normal, false);
  assert.equal(below.aa.large, true);
  assert.equal(above.ratio, 4.54);
  assert.equal(above.aa.normal, true);
  const used = above.usage.used;
  assert.equal((await withKey('/api/v1/contrast?fg=red&bg=%23fff')).status, 400);
  assert.equal((await (await withKey('/api/v1/usage')).json()).usage.used, used + 1, '잘못된 색에는 호출 수를 쓰지 않는다');

  const record = world.user('tester@example.com').keys.find((k) => !k.revoked);
  record.calls = API.dailyCalls - 1;
  assert.equal((await (await withKey('/api/v1/usage')).json()).usage.used, API.dailyCalls, '100번째는 받는다');
  const over = await withKey('/api/v1/usage');
  assert.equal(over.status, 429);
  assert.equal((await over.json()).error, 'quota');
  assert.equal(record.calls, API.dailyCalls, '막힌 호출은 세지 않는다');
});

// ── 재검사 목록 ─────────────────────────────────────────────────────────────
test('재검사 목록은 호스트와 경로만 3개까지 받고, 다시 검사하면 앞 점수와 이번 점수를 돌려준다', async () => {
  const world = createWorld();
  const cookie = await signedIn(world);
  world.pages.set('https://site.example.com/', html('<p>문서</p>'));
  const add = (host, path, who = cookie) => post(world, '/api/watches/add', { host, path }, { cookie: who });
  assert.equal((await post(world, '/api/watches/add', { host: 'site.example.com', path: '/' })).status, 401);
  for (const [host, path] of [['site.example.com', '/a?x=1'], ['site.example.com', '/a#top'], ['site.example.com', 'a'], ['site example', '/'], ['site.example.com', '/' + 'a'.repeat(500)]]) {
    assert.equal((await add(host, path)).status, 400, `${host}${path}`);
  }
  const first = await (await add('SITE.example.com', '/')).json();
  assert.equal((await (await add('site.example.com', '/')).json()).id, first.id, '같은 주소는 한 줄로 둔다');
  await add('site.example.com', '/b');
  assert.equal((await add('site.example.com', '/c')).status, 200, `${WATCHES.max}번째까지는 넣는다`);
  const fourth = await add('site.example.com', '/d');
  assert.equal(fourth.status, 429);
  assert.equal((await fourth.json()).error, 'limit');

  const finish = async (score) => {
    const scan = (await post(world, '/api/scan-url', { url: 'https://site.example.com/' }, { cookie })).headers.get('x-scan-id');
    return (await post(world, '/api/scan-finish', { scan, summary: { scanned: 10, fail: 1, ...(score === undefined ? {} : { score }) } }, { cookie })).json();
  };
  assert.deepEqual((await finish(90)).watch, { previous: null, score: 90 });
  assert.deepEqual((await finish(72)).watch, { previous: 90, score: 72 }, '점수가 내려간 것을 화면이 알릴 수 있다');
  assert.deepEqual((await finish()).watch, { previous: 72, score: null }, '점수를 내지 못한 검사는 비워 둔다');
  const list = await (await call(world, '/api/watches', { cookie })).json();
  const row = list.watches.find((w) => w.id === first.id);
  assert.equal(row.host, 'site.example.com');
  assert.equal(row.prev_score, 72);

  // 남의 목록에는 닿지 않는다
  const other = await signedIn(world, 'other@example.com');
  assert.deepEqual((await (await call(world, '/api/watches', { cookie: other })).json()).watches, []);
  await post(world, '/api/watches/remove', {}, { cookie: other });
  assert.equal((await (await call(world, '/api/watches', { cookie })).json()).watches.length, 3);
  assert.equal((await post(world, '/api/watches/remove', { id: first.id }, { cookie })).status, 200);
  assert.equal((await add('site.example.com', '/d')).status, 200, '뺀 자리에 다시 넣는다');
});

test('로그인 상태 응답은 새 기능의 한도를 함께 알리고, 다른 출처의 요청은 받지 않는다', async () => {
  const world = createWorld();
  const me = await (await call(world, '/api/me')).json();
  assert.deepEqual(me.share, { ...SHARE, items: SHARE_MAX_ITEMS, consentVersion: SHARE_CONSENT_VERSION });
  assert.deepEqual(me.api, API);
  assert.deepEqual(me.watches, WATCHES);
  assert.deepEqual(me.sitemap, { pages: SITEMAP.pages });
  const cookie = await signedIn(world);
  for (const path of ['/api/sitemap', '/api/shares/create', '/api/shares/delete', '/api/keys/create', '/api/keys/revoke', '/api/watches/add', '/api/watches/remove']) {
    const res = await call(world, path, { method: 'POST', body: {}, cookie, headers: { origin: 'https://evil.example.com' } });
    assert.equal(res.status, 403, path);
  }
});
