'use strict';
// 체험판의 서버. 정적 파일은 그대로 자산이 맡고, 여기는 /api/ 만 받는다.
// 하는 일은 넷이다 — 로그인 교환, 주소 검사용 문서 가져오기, 계정별 사용량·기록 중계, 공유 링크와 API 키.
// 화면 검사의 판정은 여기서 하지 않는다. 받아 온 문서를 브라우저가 project/engine-typescript/core 로 잰다(작업 지침)
// 두 색의 명암비를 답하는 API 만 같은 엔진의 계산 함수를 빌려 쓴다. 기준값도 엔진의 것을 쓴다

import { API, CHUNK_BYTES, CONSENT_VERSION, FILE_CONSENT_VERSION, FILES, FREE, LIMITS, PROVIDER_LABEL, SHARE, SHARE_CONSENT_VERSION, SITEMAP, WATCHES } from './lib/plans.js';
import { checkUrl } from './lib/guard.js';
import { fetchPublic } from './lib/fetcher.js';
import { needsBrowser, renderPublicPage } from './lib/render-page.js';
import { decode, sniffCharset } from '../frontend-vanilla-js/lib/remote.js';
import { badgeSvg } from '../frontend-vanilla-js/lib/badge.js';
import { SHARE_MAX_BYTES, SHARE_MAX_ITEMS, slimReport, storedLength } from '../frontend-vanilla-js/lib/share-shape.js';
import { contrastRatio } from '../project/engine-typescript/core/dist/suggest.js';
import { AA } from '../project/engine-typescript/core/dist/thresholds.js';
import { gradeOf } from '../project/engine-typescript/core/dist/score.js';
import { COOKIE, clearCookies, cookie, openSession, parseCookies, pkcePair, sessionCookies } from './lib/session.js';
import { visitOf } from './lib/visits.js';
import { authorizeUrl, configured, exchangeCode, identityOf, linkUrl, rpc, select, signOut, signOutOthers } from './lib/supabase.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// 로그인 뒤 돌아갈 자리. 받은 주소로 그대로 보내면 남의 사이트로 넘기는 통로가 된다
const NEXT = ['/try/', '/account/', '/account/#url-scan', '/pricing/'];

const json = (data, status = 200, cookies = []) => {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
};

const redirect = (location, cookies = []) => {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
};

const providersOf = (env) => (env.AUTH_PROVIDERS ?? '').split(',').map((s) => s.trim()).filter((p) => p in PROVIDER_LABEL);

const readJson = async (request) => {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  try {
    const body = JSON.parse(await request.text());
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
};

// DB 함수가 돌려준 JSON. 실패는 null 로 모은다 — 호출한 쪽이 502 로 답한다
const rpcJson = async (session, env, deps, name, args) => {
  const res = await session.call((token) => rpc(env, deps, token, name, args));
  if (res === null) return { login: false };
  if (!res.ok) {
    // 같은 계정으로 다른 곳에서 새로 로그인해 이 로그인이 밀려났다(backend-cloudflare-workers/supabase/web.sql 의 web_session_ok).
    // 판단은 DB 가 했고 여기서는 쿠키를 지워 화면이 로그인을 다시 묻게만 한다
    if (res.status === 403 && (await res.json().catch(() => null))?.message === 'session displaced') {
      session.set = clearCookies();
      return { login: false, displaced: true };
    }
    return { login: true, data: null };
  }
  return { login: true, data: await res.json().catch(() => null) };
};

// 운영 수치의 기간. 13주다 — 석 달 추이를 주 단위로 한 화면에서 본다
const ADMIN_DAYS = 91;

const count = (value) => (Number.isInteger(value) && value >= 0 && value <= 1000000 ? value : 0);

// 서버에 남기는 검사 결과는 수치뿐이다. 선택자·글귀·화면은 받지 않는다(작업 지침)
const scoreOf = (value) => (Number.isInteger(value) && value >= 0 && value <= 100 ? value : null);

const summaryOf = (raw) => ({
  // 자동 검사 점수는 브라우저가 엔진으로 낸 값이다. 검사를 다 마치지 못했으면 칸 자체를 두지 않는다
  ...(scoreOf(raw?.score) === null ? {} : { score: scoreOf(raw.score) }),
  scanned: count(raw?.scanned),
  fail: count(raw?.fail),
  undeterminable: count(raw?.undeterminable),
  issues: count(raw?.issues),
  stylesFound: count(raw?.stylesFound),
  stylesApplied: count(raw?.stylesApplied),
});

const login = async (url, env) => {
  const provider = url.searchParams.get('provider') ?? '';
  if (!providersOf(env).includes(provider)) return json({ error: 'provider' }, 400);
  const next = NEXT.includes(url.searchParams.get('next')) ? url.searchParams.get('next') : '/try/';
  const { verifier, challenge } = await pkcePair();
  // 교환에 쓸 검증값은 10분만 둔다. 로그인 창을 열어 둔 채 방치한 요청은 버린다
  return redirect(authorizeUrl(env, provider, `${url.origin}/api/auth/callback`, challenge), [cookie(COOKIE.pkce, `${verifier}|${next}`, 600)]);
};

// 한 사람이 제공자마다 계정을 따로 갖지 않게, 로그인한 계정에 다른 제공자를 잇는다.
// 이메일이 같으면 Supabase 가 알아서 한 계정으로 묶는다. 여기는 이메일이 다르거나 없는 제공자(카카오)를 위한 길이다
const link = async (url, session, env, deps) => {
  const provider = url.searchParams.get('provider') ?? '';
  if (!providersOf(env).includes(provider)) return json({ error: 'provider' }, 400);
  const { verifier, challenge } = await pkcePair();
  const res = await session.call((token) => linkUrl(env, deps, token, provider, `${url.origin}/api/auth/callback`, challenge));
  if (res === null) return redirect('/account/', session.set);
  const to = res.ok ? (await res.json().catch(() => null))?.url : null;
  let safe = false;
  try { safe = new URL(to).protocol === 'https:'; } catch { safe = false; }
  // 이미 다른 계정에 이어진 제공자이거나 Supabase 에서 수동 연결을 켜지 않은 경우다
  if (!safe) return redirect('/account/?link=failed', session.set);
  return redirect(to, [...session.set, cookie(COOKIE.pkce, `${verifier}|/account/`, 600)]);
};

const callback = async (request, url, env, deps) => {
  const [verifier, next] = (parseCookies(request.headers.get('cookie'))[COOKIE.pkce] ?? '').split('|');
  const back = NEXT.includes(next) ? next : '/try/';
  const forget = cookie(COOKIE.pkce, '', 0);
  const failed = back === '/account/#url-scan' ? '/account/?login=failed#url-scan' : '/account/?login=failed';
  const code = url.searchParams.get('code');
  // 다른 계정에 이미 이어진 제공자를 이으려 하면 제공자에서 돌아올 때 오류가 실려 온다
  if (!code || !verifier) return redirect(url.searchParams.get('error_code') === 'identity_already_exists' ? '/account/?link=taken' : failed, [forget]);
  const res = await exchangeCode(env, deps, code, verifier).catch(() => null);
  const cookies = res?.ok ? sessionCookies(await res.json().catch(() => null)) : null;
  if (!cookies) return redirect(failed, [forget]);
  // 한 계정은 한 로그인만 쓴다. 방금 한 로그인이 자리를 잡고(DB), 앞선 로그인의 갱신 토큰을 끊는다(Supabase).
  // 둘 중 DB 쪽이 막는 본체다 — 앞선 로그인의 접근 토큰은 만료 전에도 web_ 함수와 기록 읽기에서 거절된다
  const access = cookies[0].split(';')[0].split('=')[1];
  await rpc(env, deps, access, 'web_claim_session').catch(() => null);
  await signOutOthers(env, deps, access).catch(() => null);
  return redirect(back, [forget, ...cookies]);
};

const me = async (session, env, deps) => {
  const shared = {
    configured: true, providers: providersOf(env).map((id) => ({ id, label: PROVIDER_LABEL[id] })), limits: FREE, consentVersion: CONSENT_VERSION,
    files: { ...FILES, chunkBytes: CHUNK_BYTES, consentVersion: FILE_CONSENT_VERSION },
    share: { ...SHARE, items: SHARE_MAX_ITEMS, consentVersion: SHARE_CONSENT_VERSION },
    api: API, watches: WATCHES, sitemap: { pages: SITEMAP.pages },
  };
  // 회원 전용 기능을 누가 쓸 수 있는지는 여기 한 곳에서 정한다. 지금은 로그인한 사람 모두다.
  // 가입 승인제를 붙이면 이 값만 DB 의 승인 여부로 바꾼다 — 화면은 이 값만 본다
  const guest = { ...shared, user: null, features: { zip: false } };
  if (!session.access && !session.refresh) return json(guest);
  const { login: signedIn, data, displaced } = await rpcJson(session, env, deps, 'web_status', { p_consent: CONSENT_VERSION });
  if (!signedIn) return json({ ...guest, ...(displaced ? { displaced: true } : {}) }, 200, session.set);
  if (!data) return json({ error: 'upstream' }, 502, session.set);
  return json({ ...shared, user: identityOf(session.access), status: data, features: { zip: true } }, 200, session.set);
};

// 같은 isolate에서 동시에 처리하는 주소만 지문으로 표시한다. 다른 요청과 스트림이나 문서를 공유하지 않는다.
const activeScans = new Map();
const reserveScan = async (href) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(href));
  const key = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const now = Date.now();
  for (const [id, active] of activeScans) {
    if (active.until <= now) activeScans.delete(id);
  }
  if (activeScans.has(key) || activeScans.size >= LIMITS.concurrentScans) return null;
  const slot = { until: now + 60000, rendering: false };
  activeScans.set(key, slot);
  return {
    startRendering() {
      let count = 0;
      for (const active of activeScans.values()) if (active.rendering) count++;
      if (count >= LIMITS.concurrentRenders) return false;
      slot.rendering = true;
      return true;
    },
    release() {
      if (activeScans.get(key) === slot) activeScans.delete(key);
    },
  };
};

const fetchFailure = (failure, cookies) => {
  const reason = failure.reason;
  const status = reason === 'render-busy' ? 429 : reason === 'render-unavailable' ? 503 : reason === 'render-timeout' ? 504 : 422;
  const response = json({ error: 'fetch', reason, status: failure.status }, status, cookies);
  if (reason === 'render-busy') response.headers.set('retry-after', '10');
  return response;
};

const scanUrl = async (request, url, session, env, deps) => {
  const body = await readJson(request);
  // 내부 주소는 로그인 여부를 묻기 전에 거른다. 한도를 쓰지도, 바깥으로 요청을 보내지도 않는다
  const checked = checkUrl(body?.url, url.hostname);
  if (!checked.ok) return json({ error: 'blocked', reason: checked.reason }, 400);

  const state = await rpcJson(session, env, deps, 'web_status', { p_consent: CONSENT_VERSION });
  if (!state.login) return json({ error: 'login' }, 401, session.set);
  if (!state.data) return json({ error: 'upstream' }, 502, session.set);
  if (!state.data.consent) return json({ error: 'consent' }, 403, session.set);
  // 한도를 넘긴 계정으로는 바깥에 요청을 보내지 않는다. 실제 차감은 문서를 받은 뒤에 한다 —
  // 열리지 않는 주소 때문에 횟수를 잃지 않게 하려는 것이다
  if (state.data.used >= state.data.daily && state.data.bonus <= 0) return json({ error: 'quota', status: state.data }, 429, session.set);

  const slot = await reserveScan(checked.url.href);
  if (!slot) return fetchFailure({ reason: 'render-busy' }, session.set);
  try {
    return await scanPublicDocument(checked.url, url.hostname, slot, session, env, deps);
  } finally {
    slot.release();
  }
};

const scanPublicDocument = async (target, selfHost, slot, session, env, deps) => {
  const initialUrl = new URL(target);
  initialUrl.hash = '';
  const page = await fetchPublic(initialUrl.href, 'page', { deps, selfHost });
  if (!page.ok) return fetchFailure(page, session.set);
  let bytes;
  try {
    bytes = new Uint8Array(await new Response(page.body).arrayBuffer());
  } catch (error) {
    const reason = error.message === 'size' ? 'size' : error.name === 'AbortError' || error.name === 'TimeoutError' ? 'timeout' : 'network';
    return fetchFailure({ reason }, session.set);
  }
  let final = new URL(page.finalUrl);
  const renderUrl = new URL(final);
  const sameSite = renderUrl.origin === target.origin || (target.protocol === 'http:' && renderUrl.protocol === 'https:' && renderUrl.host === target.host);
  if (!renderUrl.hash && sameSite) renderUrl.hash = target.hash;
  final.hash = '';
  const charset = sniffCharset(bytes, page.charset);
  const dynamic = await needsBrowser(decode(bytes, charset), renderUrl);
  if (dynamic) {
    if (!slot.startRendering()) return fetchFailure({ reason: 'render-busy' }, session.set);
    const rendered = await renderPublicPage(env.BROWSER, renderUrl);
    if (!rendered.ok) return fetchFailure(rendered, session.set);
    bytes = rendered.bytes;
    if (rendered.finalUrl) {
      const resolved = checkUrl(rendered.finalUrl, selfHost);
      if (!resolved.ok || resolved.url.origin !== final.origin) return fetchFailure({ reason: 'render-incomplete' }, session.set);
      final = resolved.url;
      final.hash = '';
    }
  }

  // 본문 수신과 필요한 렌더링이 끝나야 차감한다. DB에는 호스트와 경로만 남긴다.
  const begun = await rpcJson(session, env, deps, 'web_begin_scan', { p_host: final.hostname, p_path: final.pathname.slice(0, 500), p_consent: CONSENT_VERSION });
  if (!begun.data?.ok) {
    if (begun.data?.reason === 'quota') return json({ error: 'quota' }, 429, session.set);
    if (begun.data?.reason === 'consent') return json({ error: 'consent' }, 403, session.set);
    return json({ error: begun.login ? 'upstream' : 'login' }, begun.login ? 502 : 401, session.set);
  }

  const headers = new Headers({
    // 받아 온 남의 문서다. 이 출처에서 문서로 해석되지 않게 바이트로만 내려보낸다
    'content-type': 'application/octet-stream',
    'content-disposition': 'attachment',
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    'x-scan-id': begun.data.id,
    'x-final-url': final.href,
    'x-charset': dynamic ? 'utf-8' : page.charset,
    'x-scan-mode': dynamic ? 'rendered' : 'static',
    'x-usage': JSON.stringify(begun.data.status),
  });
  for (const c of session.set) headers.append('set-cookie', c);
  return new Response(bytes, { headers });
};

const scanAsset = async (request, url, session, env, deps) => {
  const body = await readJson(request);
  if (!UUID.test(body?.scan ?? '')) return json({ error: 'invalid' }, 400);
  const checked = checkUrl(body?.url, url.hostname);
  if (!checked.ok) return json({ error: 'blocked', reason: checked.reason }, 400);
  // 스타일시트는 방금 시작한 검사에 딸린 것만, 정해 둔 개수까지 받는다. 세지 않으면 이 길이 아무 CSS 나 받아 주는 대리 서버가 된다
  const used = await rpcJson(session, env, deps, 'web_use_asset', { p_scan: body.scan, p_max: LIMITS.stylesPerScan });
  if (!used.login) return json({ error: 'login' }, 401, session.set);
  if (used.data !== true) return json({ error: 'limit' }, 429, session.set);
  const sheet = await fetchPublic(checked.url.href, 'style', { deps, selfHost: url.hostname });
  if (!sheet.ok) return json({ error: 'fetch', reason: sheet.reason, status: sheet.status }, 422, session.set);
  const headers = new Headers({ 'content-type': 'application/octet-stream', 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'x-charset': sheet.charset });
  for (const c of session.set) headers.append('set-cookie', c);
  return new Response(sheet.body, { headers });
};

// 사이트맵에서 같은 사이트의 페이지 주소를 읽어 준다. 한도는 쓰지 않는다 — 고른 페이지를 검사할 때 한 번씩 쓴다.
// 그래도 아무나 부르는 대리 서버가 되지 않게 주소 검사와 같은 조건(로그인 · 동의 · 남은 횟수)을 본다
const sitemap = async (request, url, session, env, deps) => {
  const body = await readJson(request);
  const checked = checkUrl(body?.url, url.hostname);
  if (!checked.ok) return json({ error: 'blocked', reason: checked.reason }, 400);
  const state = await rpcJson(session, env, deps, 'web_status', { p_consent: CONSENT_VERSION });
  if (!state.login) return json({ error: 'login' }, 401, session.set);
  if (!state.data) return json({ error: 'upstream' }, 502, session.set);
  if (!state.data.consent) return json({ error: 'consent' }, 403, session.set);
  if (state.data.used >= state.data.daily && state.data.bonus <= 0) return json({ error: 'quota', status: state.data }, 429, session.set);
  const target = /\.xml$/i.test(checked.url.pathname) ? checked.url : new URL('/sitemap.xml', checked.url.origin);
  const slot = await reserveScan('sitemap:' + target.href);
  if (!slot) return fetchFailure({ reason: 'render-busy' }, session.set);
  try {
    const got = await fetchPublic(target.href, 'sitemap', { deps, selfHost: url.hostname });
    if (!got.ok) return fetchFailure(got.reason === 'type' ? { reason: 'sitemap-type' } : got, session.set);
    let text;
    try {
      text = decode(new Uint8Array(await new Response(got.body).arrayBuffer()), got.charset || 'utf-8');
    } catch {
      return fetchFailure({ reason: 'size' }, session.set);
    }
    if (/<sitemapindex[\s>]/i.test(text)) return fetchFailure({ reason: 'sitemap-index' }, session.set);
    const host = new URL(got.finalUrl).hostname;
    const pages = [];
    const seen = new Set();
    let total = 0;
    for (const match of text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
      const page = checkUrl(match[1].replace(/&amp;/g, '&'), url.hostname);
      // 다른 사이트를 가리키는 줄은 버린다. 사이트맵 한 장으로 남의 사이트를 훑게 하지 않는다
      if (!page.ok || page.url.hostname !== host || seen.has(page.url.href)) continue;
      seen.add(page.url.href);
      total += 1;
      if (pages.length < SITEMAP.listed) pages.push(page.url.href);
    }
    if (!pages.length) return fetchFailure({ reason: 'sitemap-empty' }, session.set);
    return json({ pages, total, max: SITEMAP.pages, left: Math.max(0, state.data.daily - state.data.used) + state.data.bonus }, 200, session.set);
  } finally {
    slot.release();
  }
};

const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
// 링크와 키로 쓰는 무작위 값. 32바이트라 맞혀 볼 수 없다. DB 에는 지문만 보낸다
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// 로그인 없이 부르는 DB 함수. 공개 키로 부른다. 실패는 null 로 모은다
const publicRpc = async (env, deps, name, args) => {
  const res = await rpc(env, deps, undefined, name, args).catch(() => null);
  if (!res?.ok) return { ok: false };
  return { ok: true, data: await res.json().catch(() => null) };
};

// 공유 링크를 만든다. 받은 결과를 그대로 두지 않고 싣기로 한 칸만 다시 골라 담는다(frontend-vanilla-js/lib/share-shape.js)
const createShare = async (body, session, env, deps) => {
  const report = slimReport(body.report);
  if (!report || !SHARE.days.includes(body.days)) return json({ error: 'invalid' }, 400);
  if (storedLength(report) > SHARE_MAX_BYTES) return json({ error: 'size' }, 413);
  const token = randomToken();
  const made = await rpcJson(session, env, deps, 'web_share_create', {
    p_hash: await sha256(token), p_title: report.source, p_score: scoreOf(body.score), p_report: report, p_days: body.days, p_consent: SHARE_CONSENT_VERSION,
  });
  if (!made.login) return json({ error: 'login' }, 401, session.set);
  if (!made.data) return json({ error: 'upstream' }, 502, session.set);
  if (!made.data.ok) {
    if (made.data.reason === 'consent') return json({ error: 'consent' }, 403, session.set);
    if (made.data.reason === 'limit') return json({ error: 'limit' }, 429, session.set);
    return json({ error: 'invalid' }, 400, session.set);
  }
  // 링크의 값은 이 응답에서 한 번만 나간다. 서버에는 지문만 남아 다시 보여 줄 수 없다
  return json({ ok: true, id: made.data.id, token, expiresAt: made.data.expiresAt }, 200, session.set);
};

const readShare = async (url, env, deps) => {
  const token = url.searchParams.get('t') ?? '';
  // 값의 꼴이 아니면 DB 를 부르지 않는다
  if (!TOKEN.test(token)) return json({ error: 'invalid' }, 400);
  const got = await publicRpc(env, deps, 'web_shared', { p_hash: await sha256(token) });
  if (!got.ok) return json({ error: 'upstream' }, 502);
  // 없는 링크와 기간이 지난 링크는 구별하지 않는다
  if (!got.data?.report) return json({ error: 'not_found' }, 404);
  return json({ title: got.data.title, score: got.data.score, report: got.data.report, createdAt: got.data.createdAt, expiresAt: got.data.expiresAt });
};

// README 에 붙이는 배지. 공개되는 주소라 링크의 값이 아니라 줄 번호로 찾고 점수만 쓴다.
// 없는 번호와 기간이 지난 링크도 그림으로 답한다 — 깨진 그림 대신 "점수 없음" 이 보인다
const shareBadge = async (url, env, deps) => {
  const id = url.searchParams.get('id') ?? '';
  const got = UUID.test(id) ? await publicRpc(env, deps, 'web_share_score', { p_id: id }) : { ok: true, data: null };
  const score = got.ok ? scoreOf(got.data?.score) : null;
  return new Response(badgeSvg(score, gradeOf(score)), {
    status: got.ok ? 200 : 502,
    headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': got.ok ? 'public, max-age=3600' : 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" },
  });
};

const createKey = async (body, session, env, deps) => {
  const name = typeof body.name === 'string' ? [...body.name.replace(/[\u0000-\u001f\u007f]/g, '').trim()].slice(0, 60).join('') : '';
  if (!name) return json({ error: 'invalid' }, 400);
  const key = 'al_' + randomToken();
  const made = await rpcJson(session, env, deps, 'web_key_create', { p_name: name, p_prefix: key.slice(0, 9), p_hash: await sha256(key) });
  if (!made.login) return json({ error: 'login' }, 401, session.set);
  if (!made.data) return json({ error: 'upstream' }, 502, session.set);
  if (!made.data.ok) return made.data.reason === 'limit' ? json({ error: 'limit' }, 429, session.set) : json({ error: 'invalid' }, 400, session.set);
  // 키는 이 응답에서 한 번만 나간다
  return json({ ok: true, id: made.data.id, key }, 200, session.set);
};

// 키로 부르는 길. 쿠키를 보지 않으므로 다른 출처의 스크립트가 불러도 로그인한 사람의 권한이 실리지 않는다
const KEY = /^Bearer (al_[A-Za-z0-9_-]{43})$/;
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const keyed = async (request, url, env, deps) => {
  const key = KEY.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!key) return json({ error: 'key' }, 401);
  const path = url.pathname;
  let colors = null;
  if (path === '/api/v1/contrast') {
    colors = [url.searchParams.get('fg') ?? '', url.searchParams.get('bg') ?? ''];
    // 잘못된 입력에는 호출 수를 쓰지 않는다
    if (!colors.every((c) => HEX_COLOR.test(c))) return json({ error: 'invalid' }, 400);
  }
  const got = await publicRpc(env, deps, 'web_key_call', { p_hash: await sha256(key), p_what: path === '/api/v1/scans' ? 'scans' : 'usage' });
  if (!got.ok || !got.data) return json({ error: 'upstream' }, 502);
  if (!got.data.ok) return got.data.reason === 'quota' ? json({ error: 'quota' }, 429) : json({ error: 'key' }, 401);
  const usage = { used: got.data.used, daily: got.data.daily };
  if (path === '/api/v1/scans') return json({ scans: got.data.scans ?? [], usage });
  if (path === '/api/v1/contrast') {
    const ratio = contrastRatio(colors[0], colors[1]);
    // 판정은 반올림 전 값으로, 보여 주는 값은 내려서 준다. 화면 검사와 같은 잣대다
    return json({ fg: colors[0], bg: colors[1], ratio: Math.floor(ratio * 100) / 100, aa: { normal: ratio >= AA.minNormal, large: ratio >= AA.minLarge }, thresholds: { normal: AA.minNormal, large: AA.minLarge }, usage });
  }
  return json({ usage });
};

const HOST = /^[a-z0-9.-]{1,253}$/i;

// 파일 이름만 남긴다. 경로 · 제어 문자를 떼고 길이를 자른다 — 올린 사람의 폴더 구조가 서버에 남지 않게 한다
const fileName = (raw) => {
  if (typeof raw !== 'string') return '';
  const base = raw.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return [...base].slice(0, 120).join('');
};

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const SEQ = /^(0|[1-9]\d{0,3})$/;

// 저장한 파일 검사의 목록과 용량. 원본은 싣지 않는다
const files = async (session, env, deps) => {
  const state = await rpcJson(session, env, deps, 'web_file_status', { p_consent: FILE_CONSENT_VERSION });
  if (!state.login) return json({ error: 'login', ...(state.displaced ? { reason: 'displaced' } : {}) }, 401, session.set);
  if (!state.data) return json({ error: 'upstream' }, 502, session.set);
  const res = await session.call((token) => select(env, deps, token, 'web_file_scans?select=id,kind,name,bytes,pages,at,summary,keep,sealed&order=at.desc&limit=100'));
  if (res === null) return json({ error: 'login' }, 401, session.set);
  if (!res.ok) return json({ error: 'upstream' }, 502, session.set);
  return json({ status: state.data, files: await res.json() }, 200, session.set);
};

// 원본 한 조각을 올린다. 본문은 base64 글자뿐이어야 한다 — 그대로 DB 함수의 인자가 된다.
// 서버는 원본을 풀지도 해석하지도 않는다. 크기 · 순서 · 형식의 확인은 DB 함수가 한다(backend-cloudflare-workers/supabase/web-files.sql)
const putChunk = async (request, url, session, env, deps) => {
  const id = url.searchParams.get('id') ?? '';
  const seq = url.searchParams.get('seq') ?? '';
  if (!UUID.test(id) || !SEQ.test(seq)) return json({ error: 'invalid' }, 400);
  if (Number(request.headers.get('content-length') ?? 0) > 400_000) return json({ error: 'size' }, 413);
  const data = await request.text();
  if (!data || data.length > 400_000 || !BASE64.test(data)) return json({ error: 'invalid' }, 400);
  return relay(session, env, deps, 'web_put_chunk', { p_id: id, p_seq: Number(seq), p_data: data });
};

const getChunk = async (url, session, env, deps) => {
  const id = url.searchParams.get('id') ?? '';
  const seq = url.searchParams.get('seq') ?? '';
  if (!UUID.test(id) || !SEQ.test(seq)) return json({ error: 'invalid' }, 400);
  const got = await rpcJson(session, env, deps, 'web_file_chunk', { p_id: id, p_seq: Number(seq), p_size: CHUNK_BYTES });
  if (!got.login) return json({ error: 'login' }, 401, session.set);
  // 없는 기록 · 남의 기록 · 원본을 두지 않은 기록은 구별하지 않고 없다고 답한다
  if (typeof got.data !== 'string') return json({ error: 'not_found' }, 404, session.set);
  return json({ data: got.data }, 200, session.set);
};

// 로그인이 필요한 나머지 길. DB 함수 하나를 부르고 결과를 그대로 돌려준다
const relay = async (session, env, deps, name, args, after) => {
  const result = await rpcJson(session, env, deps, name, args);
  if (!result.login) return json({ error: 'login' }, 401, session.set);
  if (result.data === null) return json({ error: 'upstream' }, 502, session.set);
  return after ? after(result.data) : json({ ok: true, result: result.data }, 200, session.set);
};

const api = async (request, url, env, deps) => {
  const path = url.pathname;
  if (!configured(env)) return path === '/api/me' && request.method === 'GET' ? json({ configured: false }) : json({ error: 'unconfigured' }, 503);

  if (request.method === 'GET') {
    if (path === '/api/v1/usage' || path === '/api/v1/scans' || path === '/api/v1/contrast') return keyed(request, url, env, deps);
    if (path === '/api/share') return readShare(url, env, deps);
    if (path === '/api/share/badge') return shareBadge(url, env, deps);
    if (path === '/api/auth/login') return login(url, env);
    if (path === '/api/auth/callback') return callback(request, url, env, deps);
    const session = openSession(request, env, deps);
    if (path === '/api/auth/link') return link(url, session, env, deps);
    if (path === '/api/me') return me(session, env, deps);
    if (path === '/api/files') return files(session, env, deps);
    if (path === '/api/files/chunk') return getChunk(url, session, env, deps);
    if (path === '/api/admin/stats') {
      // 운영자가 아니면 DB 가 null 을 준다. 로그인하지 않은 요청과 구별하지 않고 없는 길처럼 답한다 — 이 길이 있는지도 알리지 않는다
      const stats = await rpcJson(session, env, deps, 'web_admin_stats', { p_days: ADMIN_DAYS });
      if (!stats.login || !stats.data) return json({ error: 'not_found' }, 404, session.set);
      return json({ stats: stats.data }, 200, session.set);
    }
    if (path === '/api/history') {
      const res = await session.call((token) => select(env, deps, token, 'web_url_scans?select=id,host,path,at,summary&order=at.desc&limit=100'));
      if (res === null) return json({ error: 'login' }, 401, session.set);
      if (!res.ok) return json({ error: 'upstream' }, 502, session.set);
      return json({ scans: await res.json() }, 200, session.set);
    }
    if (path === '/api/shares' || path === '/api/watches') {
      const query = path === '/api/shares' ? 'web_shares?select=id,title,score,created_at,expires_at&order=created_at.desc&limit=20' : 'web_watches?select=id,host,path,created_at,last_at,last_score,prev_score&order=created_at.desc&limit=20';
      const res = await session.call((token) => select(env, deps, token, query));
      if (res === null) return json({ error: 'login' }, 401, session.set);
      if (!res.ok) return json({ error: 'upstream' }, 502, session.set);
      return json({ [path === '/api/shares' ? 'shares' : 'watches']: await res.json() }, 200, session.set);
    }
    if (path === '/api/keys') return relay(session, env, deps, 'web_keys', {}, (data) => json(data, 200, session.set));
    return json({ error: 'not_found' }, 404);
  }

  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  // 쿠키로 로그인을 확인하므로 다른 사이트가 대신 보낸 요청을 막는다. SameSite 에 더해 출처를 직접 본다
  if (request.headers.get('origin') !== url.origin) return json({ error: 'origin' }, 403);

  const session = openSession(request, env, deps);
  if (path === '/api/scan-url') return scanUrl(request, url, session, env, deps);
  if (path === '/api/scan-asset') return scanAsset(request, url, session, env, deps);
  if (path === '/api/sitemap') return sitemap(request, url, session, env, deps);
  if (path === '/api/files/chunk') return putChunk(request, url, session, env, deps);
  if (path === '/api/auth/logout') {
    if (session.access) await signOut(env, deps, session.access).catch(() => {});
    return json({ ok: true }, 200, clearCookies());
  }
  const body = await readJson(request);
  if (!body) return json({ error: 'invalid' }, 400);
  if (path === '/api/consent') {
    // 지금 판이 아닌 동의는 받지 않는다. 옛 화면이 보낸 동의로 새 조건에 동의한 것이 되면 안 된다
    if (![CONSENT_VERSION, FILE_CONSENT_VERSION, SHARE_CONSENT_VERSION].includes(body.version)) return json({ error: 'version' }, 409);
    return relay(session, env, deps, 'web_agree', { p_version: body.version });
  }
  if (path === '/api/scan-finish') {
    if (!UUID.test(body.scan ?? '')) return json({ error: 'invalid' }, 400);
    // 재검사 목록에 있는 주소였으면 앞 점수와 이번 점수를 함께 돌려준다. 이 조회가 실패해도 검사는 마친 것이다
    return relay(session, env, deps, 'web_finish_scan', { p_scan: body.scan, p_summary: summaryOf(body.summary) }, async (saved) => {
      const watch = saved === true ? (await rpcJson(session, env, deps, 'web_watch_record', { p_scan: body.scan })).data : null;
      return json({ ok: true, result: saved, ...(watch ? { watch } : {}) }, 200, session.set);
    });
  }
  if (path === '/api/shares/create') return createShare(body, session, env, deps);
  if (path === '/api/shares/delete') {
    if (body.id !== undefined && !UUID.test(body.id)) return json({ error: 'invalid' }, 400);
    return relay(session, env, deps, 'web_share_delete', { p_id: body.id ?? null });
  }
  if (path === '/api/keys/create') return createKey(body, session, env, deps);
  if (path === '/api/keys/revoke') {
    if (!UUID.test(body.id ?? '')) return json({ error: 'invalid' }, 400);
    return relay(session, env, deps, 'web_key_revoke', { p_id: body.id });
  }
  if (path === '/api/watches/add') {
    const host = typeof body.host === 'string' ? body.host.toLowerCase() : '';
    const where = typeof body.path === 'string' ? body.path : '';
    // 기록과 같은 꼴(호스트와 경로)만 받는다. 질의 문자열과 해시는 받지 않는다
    if (!HOST.test(host) || !where.startsWith('/') || where.length > 500 || /[?#\s]/.test(where)) return json({ error: 'invalid' }, 400);
    return relay(session, env, deps, 'web_watch_add', { p_host: host, p_path: where }, (data) => (data.ok ? json({ ok: true, id: data.id }, 200, session.set) : json({ error: data.reason === 'limit' ? 'limit' : 'invalid' }, data.reason === 'limit' ? 429 : 400, session.set)));
  }
  if (path === '/api/watches/remove') {
    if (body.id !== undefined && !UUID.test(body.id)) return json({ error: 'invalid' }, 400);
    return relay(session, env, deps, 'web_watch_remove', { p_id: body.id ?? null });
  }
  if (path === '/api/files/begin') {
    const name = fileName(body.name);
    if ((body.kind !== 'zip' && body.kind !== 'html') || !name || !Number.isInteger(body.bytes) || body.bytes < 1) return json({ error: 'invalid' }, 400);
    return relay(session, env, deps, 'web_begin_file', {
      p_kind: body.kind, p_name: name, p_bytes: body.bytes, p_pages: count(body.pages) > 1000 ? 1000 : count(body.pages),
      p_summary: { ...summaryOf(body.summary), pages: count(body.pages) }, p_consent: FILE_CONSENT_VERSION,
    });
  }
  if (path === '/api/files/seal') {
    if (!UUID.test(body.id ?? '')) return json({ error: 'invalid' }, 400);
    return relay(session, env, deps, 'web_seal_file', { p_id: body.id });
  }
  if (path === '/api/files/delete') {
    if (body.id !== undefined && !UUID.test(body.id)) return json({ error: 'invalid' }, 400);
    return relay(session, env, deps, 'web_delete_files', { p_id: body.id ?? null });
  }
  if (path === '/api/history/delete') {
    if (body.id !== undefined && !UUID.test(body.id)) return json({ error: 'invalid' }, 400);
    return relay(session, env, deps, 'web_delete_scans', { p_id: body.id ?? null });
  }
  if (path === '/api/account/delete') {
    // 되돌릴 수 없는 일이라 화면이 확인 문구를 그대로 보내야 한다. 잘못 눌린 요청 한 번으로 지워지지 않게 한다
    if (body.confirm !== 'delete') return json({ error: 'confirm' }, 400);
    return relay(session, env, deps, 'web_delete_account', {}, () => json({ ok: true }, 200, clearCookies()));
  }
  return json({ error: 'not_found' }, 404);
};

// 예전 주소(workers.dev)로 온 요청은 대표 주소의 같은 길로 옮긴다. 주소가 둘이면 검색과 방문 집계가 갈리고,
// 로그인 쿠키도 주소마다 따로라 한쪽에서만 로그인된 것처럼 보인다. 읽는 요청만 옮긴다
const movedTo = (request, url, env) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (!url.hostname.endsWith('.workers.dev')) return null;
  let target;
  try { target = new URL(env.SITE_ORIGIN); } catch { return null; }
  if (target.protocol !== 'https:' || target.hostname === url.hostname) return null;
  return target.origin + url.pathname + url.search;
};

export const handle = async (request, env, deps = { fetch: (...args) => fetch(...args) }) => {
  const url = new URL(request.url);
  const moved = movedTo(request, url, env);
  if (moved) return new Response(null, { status: 301, headers: { location: moved, 'cache-control': 'public, max-age=3600' } });
  if (url.pathname.startsWith('/api/')) {
    try {
      return await api(request, url, env, deps);
    } catch {
      // 실패한 이유를 응답에 싣지 않는다. 주소·토큰이 섞여 나갈 수 있다
      return json({ error: 'server' }, 500);
    }
  }
  // 화면 요청은 그대로 자산이 답한다. 집계는 응답을 기다리게 하지 않고, 실패해도 화면에는 영향이 없다
  const visit = configured(env) ? visitOf(request, url) : null;
  if (visit) {
    const counted = Promise.resolve().then(() => rpc(env, deps, undefined, 'web_count_visit', { p_path: visit.path, p_source: visit.source })).catch(() => null);
    if (deps.waitUntil) deps.waitUntil(counted);
  }
  return env.ASSETS.fetch(request);
};

export default { fetch: (request, env, ctx) => handle(request, env, { fetch: (...args) => fetch(...args), waitUntil: (promise) => ctx.waitUntil(promise) }) };
