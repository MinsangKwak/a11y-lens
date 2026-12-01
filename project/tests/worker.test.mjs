'use strict';
// worker.test.mjs — 주소 검사 서버의 경계. 바깥으로 나가는 요청은 전부 가짜가 받는다(fake-supabase.mjs).
// 막는 규칙마다 기준선 바로 안과 바로 밖을 한 쌍 둔다(작업 지침)

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { checkUrl, isPublicV4, isPublicV6, judgeAnswers } from '../../backend-cloudflare-workers/lib/guard.js';
import { fetchPublic } from '../../backend-cloudflare-workers/lib/fetcher.js';
import { CHUNK_BYTES, CONSENT_VERSION, FILE_CONSENT_VERSION, FILES, FREE, LIMITS, PROVIDER_LABEL } from '../../backend-cloudflare-workers/lib/plans.js';
import { handle } from '../../backend-cloudflare-workers/index.js';
import { decode, failureText, fetchNotes, sniffCharset, toCache, todayKst, usageView } from '../../frontend-vanilla-js/lib/remote.js';
import { createWorld, ENV, SUPABASE, html, moved } from './fake-supabase.mjs';

const ORIGIN = 'https://lens.example.org';
const SELF = 'lens.example.org';

// ── 주소 거르기 ─────────────────────────────────────────────────────────────
test('공개된 이름의 http · https 주소만 받는다', () => {
  assert.equal(checkUrl('https://site.example.com/a?b=1', SELF).ok, true);
  assert.equal(checkUrl('http://site.example.com/', SELF).ok, true);
  const reason = (raw) => checkUrl(raw, SELF).reason;
  assert.equal(reason('ftp://site.example.com/'), 'scheme');
  assert.equal(reason('file:///etc/passwd'), 'scheme');
  assert.equal(reason('https://user:pw@site.example.com/'), 'credentials');
  assert.equal(reason('https://site.example.com:8443/'), 'port');
  assert.equal(reason('https://lens.example.org/try/'), 'self');
  assert.equal(reason('not a url'), 'invalid');
  assert.equal(reason(''), 'invalid');
});

test('숫자 주소는 어떤 꼴로 적어도 받지 않는다', () => {
  for (const raw of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'http://8.8.8.8/', 'http://169.254.169.254/latest/meta-data/']) {
    assert.equal(checkUrl(raw, SELF).reason, 'ip', raw);
  }
});

test('내부망에서만 쓰는 이름은 받지 않는다', () => {
  for (const raw of ['http://localhost/', 'http://intranet/', 'http://db.internal/', 'http://printer.local/', 'http://app.localhost/', 'http://router.lan./']) {
    assert.equal(checkUrl(raw, SELF).reason, 'internal', raw);
  }
  assert.equal(checkUrl('https://localhost.example.com/', SELF).ok, true, '이름에 낱말이 들어 있을 뿐인 공개 주소는 받는다');
});

test('주소 길이는 2048자까지', () => {
  const at = (n) => 'https://site.example.com/'.padEnd(n, 'a');
  assert.equal(checkUrl(at(LIMITS.urlLength), SELF).ok, true);
  assert.equal(checkUrl(at(LIMITS.urlLength + 1), SELF).reason, 'invalid');
});

test('IPv4 사설 · 예약 대역의 경계', () => {
  const pairs = [
    ['9.255.255.255', '10.0.0.0'], ['11.0.0.0', '10.255.255.255'],
    ['100.63.255.255', '100.64.0.0'], ['100.128.0.0', '100.127.255.255'],
    ['126.255.255.255', '127.0.0.0'], ['128.0.0.0', '127.255.255.255'],
    ['169.253.255.255', '169.254.0.0'], ['169.255.0.0', '169.254.255.255'],
    ['172.15.255.255', '172.16.0.0'], ['172.32.0.0', '172.31.255.255'],
    ['192.167.255.255', '192.168.0.0'], ['192.169.0.0', '192.168.255.255'],
    ['198.17.255.255', '198.18.0.0'], ['198.20.0.0', '198.19.255.255'],
    ['223.255.255.255', '224.0.0.0'], ['1.0.0.0', '0.255.255.255'],
  ];
  for (const [open, closed] of pairs) {
    assert.equal(isPublicV4(open), true, `${open} 은 공인`);
    assert.equal(isPublicV4(closed), false, `${closed} 은 막는다`);
  }
  assert.equal(isPublicV4('999.1.1.1'), false, '읽지 못한 주소는 공인으로 보지 않는다');
});

test('IPv6 는 인터넷에 배정된 대역만, 품고 있는 IPv4 는 속을 본다', () => {
  assert.equal(isPublicV6('2000::1'), true);
  assert.equal(isPublicV6('1fff:ffff::1'), false);
  assert.equal(isPublicV6('3fef:ffff::1'), true);
  assert.equal(isPublicV6('4000::1'), false);
  for (const closed of ['::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001:db8::1', '2001:0:1::1', '3fff::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::1', 'zz::1']) {
    assert.equal(isPublicV6(closed), false, closed);
  }
  assert.equal(isPublicV6('::ffff:8.8.8.8'), true);
  assert.equal(isPublicV6('2606:4700:4700::1111'), true);
});

test('DNS 응답에 내부 주소가 하나라도 섞이면 막는다', () => {
  assert.deepEqual(judgeAnswers([{ type: 1, data: '93.184.216.34' }]), { ok: true });
  assert.equal(judgeAnswers([{ type: 1, data: '93.184.216.34' }, { type: 1, data: '10.0.0.5' }]).reason, 'private');
  assert.equal(judgeAnswers([{ type: 28, data: '::1' }]).reason, 'private');
  assert.equal(judgeAnswers([{ type: 5, data: 'cdn.example.net.' }]).reason, 'unresolved', '별칭만 있고 주소가 없으면 없는 이름이다');
  assert.equal(judgeAnswers([]).reason, 'unresolved');
});

// ── 받아 오기 ───────────────────────────────────────────────────────────────
const get = (world, url, kind = 'page') => fetchPublic(url, kind, { deps: { fetch: world.fetch }, selfHost: SELF });
const text = async (result) => new TextDecoder().decode(await new Response(result.body).arrayBuffer());

test('문서를 받아 오고 대상 사이트에는 쿠키 · 인증을 보내지 않는다', async () => {
  const world = createWorld();
  world.pages.set('https://site.example.com/', html('<p>안녕</p>', 'text/html; charset=EUC-KR'));
  const got = await get(world, 'https://site.example.com/');
  assert.equal(got.ok, true);
  assert.equal(got.charset, 'euc-kr');
  assert.equal(await text(got), '<p>안녕</p>');
  const sent = world.sent('site.example.com')[0].headers;
  assert.deepEqual(Object.keys(sent).sort(), ['accept', 'user-agent']);
});

test('리다이렉트는 3번까지 따라가고 4번째에서 멈춘다', async () => {
  const chain = (n) => {
    const world = createWorld();
    for (let i = 0; i < n; i += 1) world.pages.set(`https://site.example.com/${i}`, moved(`/${i + 1}`));
    world.pages.set(`https://site.example.com/${n}`, html('끝'));
    return get(world, 'https://site.example.com/0');
  };
  const three = await chain(LIMITS.redirects);
  assert.equal(three.ok, true);
  assert.equal(three.finalUrl, 'https://site.example.com/3');
  assert.equal((await chain(LIMITS.redirects + 1)).reason, 'redirects');
});

test('내부로 넘기는 리다이렉트는 따라가지 않는다', async () => {
  const world = createWorld();
  world.dns.set('rebind.example.com', ['10.0.0.8']);
  world.pages.set('https://site.example.com/a', moved('http://169.254.169.254/latest/meta-data/'));
  world.pages.set('https://site.example.com/b', moved('http://localhost/admin'));
  world.pages.set('https://site.example.com/c', moved('https://rebind.example.com/'));
  assert.equal((await get(world, 'https://site.example.com/a')).reason, 'ip');
  assert.equal((await get(world, 'https://site.example.com/b')).reason, 'internal');
  assert.equal((await get(world, 'https://site.example.com/c')).reason, 'private');
  assert.deepEqual(world.sent('rebind.example.com'), [], '내부 주소를 가리키는 이름으로는 요청을 보내지 않는다');
});

test('주소를 확인하지 못하면 보내지 않는다', async () => {
  const world = createWorld();
  world.dnsDown = true;
  world.pages.set('https://site.example.com/', html('x'));
  assert.equal((await get(world, 'https://site.example.com/')).reason, 'dns');
  assert.deepEqual(world.sent('site.example.com'), []);
  world.dnsDown = false;
  assert.equal((await get(world, 'https://nowhere.example.com/')).reason, 'unresolved');
});

test('정해 둔 크기까지만 받는다', async () => {
  const world = createWorld();
  const sheet = (bytes) => () => new Response(new Uint8Array(bytes), { headers: { 'content-type': 'text/css' } });
  world.pages.set('https://site.example.com/fit.css', sheet(LIMITS.styleBytes));
  world.pages.set('https://site.example.com/over.css', sheet(LIMITS.styleBytes + 1));
  world.pages.set('https://site.example.com/declared.css', () => new Response('a', { headers: { 'content-type': 'text/css', 'content-length': String(LIMITS.styleBytes + 1) } }));
  const fit = await get(world, 'https://site.example.com/fit.css', 'style');
  assert.equal((await new Response(fit.body).arrayBuffer()).byteLength, LIMITS.styleBytes);
  const over = await get(world, 'https://site.example.com/over.css', 'style');
  await assert.rejects(new Response(over.body).arrayBuffer(), '한 바이트라도 넘으면 흐름을 끊는다');
  assert.equal((await get(world, 'https://site.example.com/declared.css', 'style')).reason, 'size');
});

test('문서는 HTML, 스타일시트는 CSS 여야 한다', async () => {
  const world = createWorld();
  world.pages.set('https://site.example.com/data', html('{}', 'application/json'));
  world.pages.set('https://site.example.com/page', html('<p>', 'text/html'));
  world.pages.set('https://site.example.com/missing', () => new Response('', { status: 404, headers: { 'content-type': 'text/html' } }));
  assert.equal((await get(world, 'https://site.example.com/data')).reason, 'type');
  assert.equal((await get(world, 'https://site.example.com/page', 'style')).reason, 'type', 'HTML 을 스타일시트로 받아 가지 못한다');
  const missing = await get(world, 'https://site.example.com/missing');
  assert.deepEqual([missing.reason, missing.status], ['status', 404]);
});

// ── API ─────────────────────────────────────────────────────────────────────
const cookieOf = (tokens) => `__Host-al-at=${tokens.access_token}; __Host-al-rt=${tokens.refresh_token}`;
const call = (world, path, { method = 'GET', body, cookie, origin = ORIGIN, env = ENV } = {}) => handle(new Request(ORIGIN + path, {
  method,
  headers: { ...(cookie ? { cookie } : {}), ...(method === 'POST' ? { origin, 'content-type': 'application/json' } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
}), env, { fetch: world.fetch });
const post = (world, path, body, options = {}) => call(world, path, { method: 'POST', body, ...options });

// 로그인하고 동의까지 마친 계정
const ready = async () => {
  const world = createWorld();
  const cookie = cookieOf(world.signIn());
  assert.equal((await post(world, '/api/consent', { version: CONSENT_VERSION }, { cookie })).status, 200);
  world.pages.set('https://site.example.com/notice?token=secret', html('<p>공지</p>'));
  return { world, cookie };
};

test('설정이 비었거나 RLS 를 무시하는 키가 들어오면 로그인을 켜지 않는다', async () => {
  const world = createWorld();
  const off = { SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '' };
  assert.deepEqual(await (await call(world, '/api/me', { env: off })).json(), { configured: false });
  assert.equal((await post(world, '/api/scan-url', { url: 'https://site.example.com/' }, { env: off })).status, 503);
  const role = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');
  for (const key of ['sb_secret_abc', `h.${role}.s`]) {
    assert.deepEqual(await (await call(world, '/api/me', { env: { ...ENV, SUPABASE_PUBLISHABLE_KEY: key } })).json(), { configured: false });
  }
  assert.deepEqual(world.calls, [], '꺼진 채로는 바깥에 아무것도 보내지 않는다');
});

test('로그인은 검증값을 쿠키에 두고 제공자로 보낸 뒤, 돌아오면 토큰을 HttpOnly 쿠키로만 준다', async () => {
  const world = createWorld();
  const go = await call(world, '/api/auth/login?provider=github&next=/account/');
  const to = new URL(go.headers.get('location'));
  assert.equal(to.origin + to.pathname, `${SUPABASE}/auth/v1/authorize`);
  assert.equal(to.searchParams.get('redirect_to'), `${ORIGIN}/api/auth/callback`);
  assert.equal(to.searchParams.get('code_challenge_method'), 's256');
  const pkce = go.headers.getSetCookie()[0];
  assert.match(pkce, /^__Host-al-pk=[\w-]{43}\|\/account\/; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);

  const back = await call(world, '/api/auth/callback?code=good', { cookie: pkce.split(';')[0] });
  assert.equal(back.headers.get('location'), '/account/');
  const set = back.headers.getSetCookie();
  assert.equal(set.length, 3);
  for (const c of set) assert.match(c, /; HttpOnly; Secure; SameSite=Lax; /);
  assert.equal(await back.text(), '', '토큰을 본문에 싣지 않는다');

  assert.equal((await call(world, '/api/auth/callback?code=bad', { cookie: pkce.split(';')[0] })).headers.get('location'), '/account/?login=failed');
  assert.equal((await call(world, '/api/auth/callback?code=good')).headers.get('location'), '/account/?login=failed', '검증값 없이 돌아온 요청은 받지 않는다');
  assert.equal((await call(world, '/api/auth/login?provider=naver')).status, 400, '켜지 않은 제공자로는 보내지 않는다');
  const elsewhere = await call(world, '/api/auth/login?provider=github&next=https://evil.example/');
  assert.match(elsewhere.headers.getSetCookie()[0], /\|\/try\/;/, '돌아갈 자리는 정해 둔 화면뿐이다');
});

test('로그인한 계정에 다른 제공자를 잇고, 이미 이어진 제공자와 로그인 없는 요청은 제공자로 보내지 않는다', async () => {
  const world = createWorld();
  const cookie = cookieOf(world.signIn());
  const me = await (await call(world, '/api/me', { cookie })).json();
  // 회원 전용 기능은 서버가 정해 내려 준다. 로그인하지 않으면 꺼져 있다
  assert.deepEqual([me.features, (await (await call(world, '/api/me')).json()).features], [{ zip: true }, { zip: false }]);
  assert.deepEqual(me.user.providers, ['github']);
  assert.deepEqual(me.providers.map((p) => p.id), ['github', 'google', 'kakao']);
  const go = await call(world, '/api/auth/link?provider=kakao', { cookie });
  assert.match(go.headers.get('location'), /^https:\/\/provider\.example\/kakao\?challenge=[\w-]{43}$/);
  assert.match(go.headers.getSetCookie().join(), /__Host-al-pk=[\w-]{43}\|\/account\/;/);
  assert.equal((await call(world, '/api/auth/link?provider=github', { cookie })).headers.get('location'), '/account/?link=failed');
  assert.equal((await call(world, '/api/auth/link?provider=kakao')).headers.get('location'), '/account/');
  assert.equal((await call(world, '/api/auth/link?provider=naver', { cookie })).status, 400);
  const taken = await call(world, '/api/auth/callback?error_code=identity_already_exists', { cookie });
  assert.equal(taken.headers.get('location'), '/account/?link=taken');
});

test('한 계정은 한 로그인만 쓴다. 새로 로그인하면 앞선 로그인은 검사도 기록 읽기도 갱신도 못 한다', async () => {
  const { world, cookie: first } = await ready();
  const firstTokens = Object.fromEntries(first.split('; ').map((c) => c.split('=')));
  // 같은 계정으로 다른 기기에서 로그인한다
  const go = await call(world, '/api/auth/login?provider=github');
  const back = await call(world, '/api/auth/callback?code=good', { cookie: go.headers.getSetCookie()[0].split(';')[0] });
  const second = back.headers.getSetCookie().filter((c) => !c.startsWith('__Host-al-pk')).map((c) => c.split(';')[0]).join('; ');
  assert.equal((await (await call(world, '/api/me', { cookie: second })).json()).user.email, 'tester@example.com', '새 로그인은 그대로 쓴다');

  const before = world.sent('site.example.com').length;
  const scan = await post(world, '/api/scan-url', { url: 'https://site.example.com/notice?token=secret' }, { cookie: first });
  assert.equal(scan.status, 401);
  assert.equal(world.sent('site.example.com').length, before, '밀려난 로그인으로는 바깥에 요청하지 않는다');
  assert.match(scan.headers.getSetCookie().join(), /__Host-al-at=; .*Max-Age=0/, '밀려난 기기의 쿠키를 지운다');
  const me = await (await call(world, '/api/me', { cookie: first })).json();
  assert.equal(me.user, null);
  assert.equal(me.displaced, true, '왜 로그인이 끝났는지 화면이 말할 수 있게 알린다');
  assert.deepEqual((await (await call(world, '/api/history', { cookie: first })).json()).scans, []);
  // 접근 토큰이 만료된 뒤 갱신으로 되살아나지도 못한다
  world.expire(firstTokens['__Host-al-at']);
  assert.equal((await (await call(world, '/api/me', { cookie: first })).json()).user, null);
  assert.equal((await post(world, '/api/scan-url', { url: 'https://site.example.com/notice?token=secret' }, { cookie: second })).status, 200);
});

// 원본을 조각으로 올린다. 화면(frontend-vanilla-js/lib/api.js)이 하는 일을 그대로 한다
const upload = async (world, cookie, id, bytes) => {
  for (let seq = 0; seq * CHUNK_BYTES < bytes.length; seq += 1) {
    const piece = bytes.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES).toString('base64');
    const res = await handle(new Request(`${ORIGIN}/api/files/chunk?id=${id}&seq=${seq}`, { method: 'POST', headers: { cookie, origin: ORIGIN, 'content-type': 'text/plain' }, body: piece }), ENV, { fetch: world.fetch });
    assert.equal((await res.json()).result, true);
  }
  return (await (await post(world, '/api/files/seal', { id }, { cookie })).json()).result;
};

test('파일 검사는 동의한 계정만 남기고, 이름은 경로를 떼고, 원본은 조각으로 받아 본인에게만 돌려준다', async () => {
  const world = createWorld();
  const cookie = cookieOf(world.signIn());
  const item = { kind: 'zip', name: 'C:\\work\\고객사\\site.zip', bytes: 0, pages: 3, summary: { scanned: 40, fail: 2, undeterminable: 1, issues: 4, selector: '#secret' } };
  // 두 조각이 되는 크기의 ZIP 꼴
  const bytes = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(CHUNK_BYTES, 65)]);
  item.bytes = bytes.length;

  assert.equal((await post(world, '/api/files/begin', item)).status, 401, '로그인 없이는 남기지 않는다');
  const early = await (await post(world, '/api/files/begin', item, { cookie })).json();
  assert.equal(early.result.reason, 'consent', '주소 검사 동의와 별개로 원본 저장 동의를 받는다');
  assert.equal((await post(world, '/api/consent', { version: 'files-old' }, { cookie })).status, 409);
  assert.equal((await post(world, '/api/consent', { version: FILE_CONSENT_VERSION }, { cookie })).status, 200);

  const begun = (await (await post(world, '/api/files/begin', item, { cookie })).json()).result;
  assert.equal(begun.store, true);
  assert.equal(await upload(world, cookie, begun.id, bytes), true);

  const list = await (await call(world, '/api/files', { cookie })).json();
  assert.equal(list.files[0].name, 'site.zip', '올린 사람의 폴더 경로는 남기지 않는다');
  assert.deepEqual(list.files[0].summary, { scanned: 40, fail: 2, undeterminable: 1, issues: 4, stylesFound: 0, stylesApplied: 0, pages: 3 }, '요약은 수치만');
  assert.equal('source' in list.files[0], false, '목록에는 원본을 싣지 않는다');
  assert.equal(list.status.usedBytes, bytes.length);

  const parts = [];
  for (let seq = 0; seq < 2; seq += 1) parts.push(Buffer.from((await (await call(world, `/api/files/chunk?id=${begun.id}&seq=${seq}`, { cookie })).json()).data, 'base64'));
  assert.equal(Buffer.concat(parts).equals(bytes), true, '내려받은 원본이 올린 것과 같다');

  const other = cookieOf(world.signIn('other@example.com'));
  assert.equal((await call(world, `/api/files/chunk?id=${begun.id}&seq=0`, { cookie: other })).status, 404, '남의 원본은 없다고 답한다');
  assert.equal((await call(world, '/api/files/chunk?id=nope&seq=0', { cookie })).status, 400);

  assert.equal((await (await post(world, '/api/files/delete', { id: begun.id }, { cookie })).json()).result, 1);
  assert.equal((await call(world, `/api/files/chunk?id=${begun.id}&seq=0`, { cookie })).status, 404, '지운 원본은 내려받지 못한다');
});

test('원본 한 개의 한도를 넘으면 요약만 남기고, 형식이 다르거나 base64 가 아닌 조각은 받지 않는다', async () => {
  const world = createWorld();
  const cookie = cookieOf(world.signIn());
  await post(world, '/api/consent', { version: FILE_CONSENT_VERSION }, { cookie });
  const begin = async (kind, bytes) => (await (await post(world, '/api/files/begin', { kind, name: `a.${kind}`, bytes, pages: 1, summary: {} }, { cookie })).json()).result;
  assert.equal((await begin('zip', FILES.fileBytes)).store, true, '한도와 같은 크기는 원본을 둔다');
  const over = await begin('zip', FILES.fileBytes + 1);
  assert.equal(over.store, false);
  assert.equal(over.why, 'size');

  const fake = await begin('zip', 5);
  assert.equal(await upload(world, cookie, fake.id, Buffer.from('<p>a ')), false, '내용이 ZIP 이 아니면 원본을 두지 않는다');
  const raw = await handle(new Request(`${ORIGIN}/api/files/chunk?id=${fake.id}&seq=0`, { method: 'POST', headers: { cookie, origin: ORIGIN, 'content-type': 'text/plain' }, body: '","p_id":"x' }), ENV, { fetch: world.fetch });
  assert.equal(raw.status, 400, 'base64 가 아닌 본문은 DB 로 넘기지 않는다');
  assert.equal((await post(world, '/api/files/begin', { kind: 'exe', name: 'a.exe', bytes: 5, pages: 1, summary: {} }, { cookie })).status, 400);
  assert.equal((await post(world, '/api/files/begin', { kind: 'zip', name: '../', bytes: 5, pages: 1, summary: {} }, { cookie })).status, 400, '이름이 경로뿐이면 받지 않는다');
});

test('다른 출처가 보낸 POST 는 받지 않는다', async () => {
  const { world, cookie } = await ready();
  assert.equal((await post(world, '/api/history/delete', {}, { cookie, origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(world, '/api/history/delete', {}, { cookie })).status, 200);
});

test('주소 검사는 로그인 → 동의 → 한도 순으로 확인하고, 기록에는 호스트와 경로만 남긴다', async () => {
  const world = createWorld();
  world.pages.set('https://site.example.com/notice?token=secret', html('<p>공지</p>'));
  const url = 'https://site.example.com/notice?token=secret';
  assert.equal((await post(world, '/api/scan-url', { url })).status, 401);
  const cookie = cookieOf(world.signIn());
  const before = await post(world, '/api/scan-url', { url }, { cookie });
  assert.deepEqual([before.status, (await before.json()).error], [403, 'consent']);
  assert.deepEqual(world.sent('site.example.com'), [], '동의 전에는 대상 사이트에 요청하지 않는다');
  assert.equal((await post(world, '/api/consent', { version: 'old' }, { cookie })).status, 409, '지난 판의 동의는 받지 않는다');
  await post(world, '/api/consent', { version: CONSENT_VERSION }, { cookie });

  const got = await post(world, '/api/scan-url', { url }, { cookie });
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'application/octet-stream', '받아 온 문서를 이 출처의 HTML 로 내려보내지 않는다');
  assert.equal(got.headers.get('x-final-url'), url);
  assert.equal(JSON.parse(got.headers.get('x-usage')).used, 1);
  assert.equal(await got.text(), '<p>공지</p>');
  const [scan] = world.scans();
  assert.deepEqual([scan.host, scan.path], ['site.example.com', '/notice']);
  assert.equal(JSON.stringify(world.scans()).includes('secret'), false, '물음표 뒤는 서버에 남기지 않는다');
});

test('하루 5번째까지 받고 6번째는 대상 사이트에 요청하지 않고 막는다', async () => {
  const { world, cookie } = await ready();
  const url = 'https://site.example.com/notice?token=secret';
  for (let i = 1; i <= FREE.dailyScans; i += 1) assert.equal((await post(world, '/api/scan-url', { url }, { cookie })).status, 200, `${i}번째`);
  const sent = world.sent('site.example.com').length;
  const over = await post(world, '/api/scan-url', { url }, { cookie });
  assert.deepEqual([over.status, (await over.json()).error], [429, 'quota']);
  assert.equal(world.sent('site.example.com').length, sent);
  world.user('tester@example.com').bonus = 1;
  assert.equal((await post(world, '/api/scan-url', { url }, { cookie })).status, 200, '추가 검사권이 있으면 한 번 더 받는다');
  assert.equal((await post(world, '/api/scan-url', { url }, { cookie })).status, 429);
});

test('받지 못한 검사와 걸러진 주소는 횟수를 쓰지 않는다', async () => {
  const { world, cookie } = await ready();
  const gone = await post(world, '/api/scan-url', { url: 'https://site.example.com/none' }, { cookie });
  assert.deepEqual([gone.status, (await gone.json()).reason], [422, 'status']);
  const calls = world.calls.length;
  const inner = await post(world, '/api/scan-url', { url: 'http://169.254.169.254/' }, { cookie });
  assert.deepEqual([inner.status, (await inner.json()).reason], [400, 'ip']);
  assert.equal(world.calls.length, calls, '걸러진 주소로는 로그인 확인조차 보내지 않는다');
  assert.equal(world.user('tester@example.com').used, 0);
});

test('스타일시트는 자기 검사에 딸린 것만 12장까지 받는다', async () => {
  const { world, cookie } = await ready();
  world.pages.set('https://site.example.com/a.css', html('p{color:#999}', 'text/css'));
  const page = await post(world, '/api/scan-url', { url: 'https://site.example.com/notice?token=secret' }, { cookie });
  const scan = page.headers.get('x-scan-id');
  const sheet = (options = {}) => post(world, '/api/scan-asset', { scan, url: 'https://site.example.com/a.css' }, { cookie, ...options });
  for (let i = 1; i <= LIMITS.stylesPerScan; i += 1) assert.equal((await sheet()).status, 200, `${i}장째`);
  assert.equal((await sheet()).status, 429);
  const other = cookieOf(world.signIn('other@example.com'));
  assert.equal((await sheet({ cookie: other })).status, 429, '남의 검사에 딸려 받지 못한다');
  assert.equal((await post(world, '/api/scan-asset', { scan: 'nope', url: 'https://site.example.com/a.css' }, { cookie })).status, 400);
});

test('검사 결과는 수치만 서버에 남긴다', async () => {
  const { world, cookie } = await ready();
  const page = await post(world, '/api/scan-url', { url: 'https://site.example.com/notice?token=secret' }, { cookie });
  const scan = page.headers.get('x-scan-id');
  await post(world, '/api/scan-finish', { scan, summary: { scanned: 12, fail: 3, undeterminable: '<b>', issues: -1, selector: 'body > p', text: '고객사 문구' } }, { cookie });
  assert.deepEqual(world.scans()[0].summary, { scanned: 12, fail: 3, undeterminable: 0, issues: 0, stylesFound: 0, stylesApplied: 0 });
  const list = await (await call(world, '/api/history', { cookie })).json();
  assert.deepEqual(Object.keys(list.scans[0]).sort(), ['at', 'host', 'id', 'path', 'summary']);
});

test('만료된 토큰은 한 번 갱신해 이어 가고, 갱신도 거절되면 쿠키를 지운다', async () => {
  const world = createWorld();
  const tokens = world.signIn();
  world.expire(tokens.access_token);
  const renewed = await call(world, '/api/me', { cookie: cookieOf(tokens) });
  assert.equal((await renewed.json()).user.email, 'tester@example.com');
  assert.equal(renewed.headers.getSetCookie().length, 2, '새 토큰을 쿠키로 돌려준다');
  // 이미 쓴 갱신 토큰은 다시 쓰지 못한다
  const stale = await call(world, '/api/me', { cookie: cookieOf(tokens) });
  assert.equal((await stale.json()).user, null);
  assert.match(stale.headers.getSetCookie().join(), /__Host-al-rt=; .*Max-Age=0/);
});

test('기록과 계정을 지운다. 계정은 확인 문구가 있어야 지운다', async () => {
  const { world, cookie } = await ready();
  await post(world, '/api/scan-url', { url: 'https://site.example.com/notice?token=secret' }, { cookie });
  await post(world, '/api/scan-url', { url: 'https://site.example.com/notice?token=secret' }, { cookie });
  const [first] = world.scans();
  assert.equal((await (await post(world, '/api/history/delete', { id: first.id }, { cookie })).json()).result, 1);
  assert.equal((await (await post(world, '/api/history/delete', {}, { cookie })).json()).result, 1);
  assert.equal(world.user('tester@example.com').used, 2, '기록을 지워도 쓴 횟수는 돌아오지 않는다');
  assert.equal((await post(world, '/api/account/delete', {}, { cookie })).status, 400);
  const gone = await post(world, '/api/account/delete', { confirm: 'delete' }, { cookie });
  assert.match(gone.headers.getSetCookie().join(), /Max-Age=0/);
  assert.equal(world.user('tester@example.com'), undefined);
});

// ── 화면이 약속하는 숫자 ────────────────────────────────────────────────────
test('무료 한도는 DB · 서버 · 요금제 화면이 같은 숫자를 쓴다', async () => {
  const sql = await readFile(new URL('../../backend-cloudflare-workers/supabase/web.sql', import.meta.url), 'utf8');
  const seed = /values \('free', (\d+), (\d+), (\d+)\)/.exec(sql).slice(1).map(Number);
  assert.deepEqual(seed, [FREE.dailyScans, FREE.storedScans, FREE.retentionDays]);
  const page = await readFile(new URL('../../frontend-vanilla-js/pricing/index.html', import.meta.url), 'utf8');
  const shown = (id) => Number(new RegExp(`id="${id}">(\\d+)<`).exec(page)[1]);
  assert.deepEqual([shown('free-daily'), shown('free-stored'), shown('free-days')], seed);
  assert.match(page, new RegExp(`스타일시트는 ${LIMITS.stylesPerScan}장\\(장마다 ${LIMITS.styleBytes / 1024}KB\\)`));
  assert.match(page, new RegExp(`문서는 ${LIMITS.pageBytes / 1024 / 1024}MB`));
  // 원본 저장 한도도 DB 의 기본값 · 서버 · 요금제 화면이 같아야 한다
  const files = await readFile(new URL('../../backend-cloudflare-workers/supabase/web-files.sql', import.meta.url), 'utf8');
  assert.deepEqual([Number(/file_bytes\s+bigint not null default (\d+)/.exec(files)[1]), Number(/storage_bytes bigint not null default (\d+)/.exec(files)[1])], [FILES.fileBytes, FILES.storageBytes]);
  assert.deepEqual([shown('free-file') * 1e6, shown('free-storage') * 1e6], [FILES.fileBytes, FILES.storageBytes]);
  // 처리방침이 적는 보관 건수 · 기간 · 로그인 제공자도 같은 값을 쓴다
  const privacy = await readFile(new URL('../../frontend-vanilla-js/privacy/index.html', import.meta.url), 'utf8');
  assert.match(privacy, new RegExp(`최근 ${FREE.storedScans}건까지, ${FREE.retentionDays}일 동안`));
  const providers = /"AUTH_PROVIDERS": "([^"]*)"/.exec(await readFile(new URL('../../backend-cloudflare-workers/wrangler.jsonc', import.meta.url), 'utf8'))[1].split(',');
  for (const id of providers) assert.ok(privacy.includes(PROVIDER_LABEL[id]), id);
});

// ── 브라우저 쪽 규칙 ────────────────────────────────────────────────────────
test('하루는 한국 시간 자정에 바뀐다', () => {
  assert.equal(todayKst(new Date('2026-11-23T14:59:59Z')), '2026-11-23');
  assert.equal(todayKst(new Date('2026-11-23T15:00:00Z')), '2026-11-24');
});

test('남겨 둔 사용량은 날이 바뀌면 0 에서 다시 센다', () => {
  const me = { configured: true, user: { email: 'a@example.com' }, status: { plan: 'free', used: 5, daily: 5, bonus: 2, stored: 7, storedLimit: 30 } };
  const cache = toCache(me, '2026-11-23');
  assert.equal(JSON.stringify(cache).includes('a@example.com'), false, '누구인지는 브라우저에 남기지 않는다');
  assert.deepEqual([usageView(cache, '2026-11-23').used, usageView(cache, '2026-11-23').left], [5, 2]);
  assert.deepEqual([usageView(cache, '2026-11-24').used, usageView(cache, '2026-11-24').left], [0, 7]);
  assert.deepEqual(usageView(toCache({ configured: true, user: null }, '2026-11-23'), '2026-11-23'), { signedIn: false });
});

test('문서의 글자 인코딩은 응답 머리글, 문서의 선언, UTF-8 순으로 정한다', () => {
  const bytes = (s) => Uint8Array.from(Buffer.from(s, 'latin1'));
  assert.equal(sniffCharset(bytes('<meta charset="euc-kr">'), 'UTF-8'), 'utf-8');
  assert.equal(sniffCharset(bytes('<meta charset="euc-kr">')), 'euc-kr');
  assert.equal(sniffCharset(bytes('<meta http-equiv="Content-Type" content="text/html; charset=EUC-KR">')), 'euc-kr');
  assert.equal(sniffCharset(bytes('<p>')), 'utf-8');
  // "한글" 의 EUC-KR 바이트
  assert.equal(decode(Uint8Array.from([0xc7, 0xd1, 0xb1, 0xdb]), 'euc-kr'), '한글');
  assert.equal(decode(new TextEncoder().encode('한글'), 'no-such-charset'), '한글');
});

test('반영하지 못한 스타일은 경고로 적는다', () => {
  const base = { stylesFound: 3, stylesApplied: 3, imports: 0, scripts: 0, frames: 0 };
  assert.deepEqual(fetchNotes(base), []);
  const missed = fetchNotes({ ...base, stylesApplied: 2, imports: 1, scripts: 4 });
  assert.deepEqual(missed.map((n) => n.warn), [true, true, false]);
  assert.match(missed[0].text, /3개 중 1개/);
});

test('실패는 고칠 수 있는 말로 바꾼다', () => {
  assert.match(failureText(400, { error: 'blocked', reason: 'ip' }), /숫자로 된 주소/);
  assert.match(failureText(422, { error: 'fetch', reason: 'status', status: 404 }), /404/);
  assert.match(failureText(422, { error: 'fetch', reason: 'internal' }), /내부망/);
  assert.match(failureText(429, { error: 'quota' }), /자정/);
  assert.match(failureText(401, null), /다시 로그인/);
  assert.match(failureText(500, null), /잠시 뒤/);
});
