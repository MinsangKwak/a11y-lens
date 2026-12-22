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
import { sha256Hex } from '../frontend-vanilla-js/lib/digest.js';
import { SHARE_MAX_BYTES, SHARE_MAX_ITEMS, slimReport, storedLength } from '../frontend-vanilla-js/lib/share-shape.js';
import { contrastRatio } from '../project/engine-typescript/core/dist/suggest.js';
import { AA } from '../project/engine-typescript/core/dist/thresholds.js';
import { gradeOf } from '../project/engine-typescript/core/dist/score.js';
import { COOKIE, clearCookies, cookie, openSession, parseCookies, pkcePair, sessionCookies } from './lib/session.js';
import { OPERATOR, countingOn, kstDay, seenCookie, visitOf } from './lib/visits.js';
import { configured, identityOf, supabase } from './lib/supabase.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// 로그인 뒤 돌아갈 자리. 받은 주소로 그대로 보내면 남의 사이트로 넘기는 통로가 된다
const NEXT = ['/try/', '/try/?kind=zip', '/account/', '/account/#url-scan', '/pricing/'];

const headersWith = (fields, cookies) => {
  const headers = new Headers(fields);
  for (const c of cookies) headers.append('set-cookie', c);
  return headers;
};

const json = (data, status = 200, cookies = []) => new Response(JSON.stringify(data), {
  status, headers: headersWith({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, cookies),
});

const redirect = (location, cookies = []) => new Response(null, { status: 302, headers: headersWith({ location, 'cache-control': 'no-store' }, cookies) });

// 받아 온 남의 문서다. 이 출처에서 문서로 해석되지 않게 바이트로만 내려보낸다
const bytesResponse = (body, fields, cookies) => new Response(body, {
  headers: headersWith({ 'content-type': 'application/octet-stream', 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...fields }, cookies),
});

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

// 운영 수치의 기간. 13주다 — 석 달 추이를 주 단위로 한 화면에서 본다
const ADMIN_DAYS = 91;

const count = (value) => (Number.isInteger(value) && value >= 0 && value <= 1000000 ? value : 0);

// 서버에 남기는 검사 결과는 수치뿐이다. 선택자·글귀·화면은 받지 않는다(작업 지침)
const scoreOf = (value) => (Number.isInteger(value) && value >= 0 && value <= 100 ? value : null);

const summaryOf = (raw) => ({
  // 자동 검사 점수는 브라우저가 엔진으로 낸 값이다. 검사를 다 마치지 못했으면 칸 자체를 두지 않는다
  ...(scoreOf(raw?.score) === null ? {} : { score: raw.score, ...(count(raw.scoring) ? { scoring: raw.scoring } : {}) }),
  scanned: count(raw?.scanned),
  fail: count(raw?.fail),
  undeterminable: count(raw?.undeterminable),
  issues: count(raw?.issues),
  stylesFound: count(raw?.stylesFound),
  stylesApplied: count(raw?.stylesApplied),
});

const login = async (url, env, db) => {
  const provider = url.searchParams.get('provider') ?? '';
  if (!providersOf(env).includes(provider)) return json({ error: 'provider' }, 400);
  const next = NEXT.includes(url.searchParams.get('next')) ? url.searchParams.get('next') : '/try/';
  const { verifier, challenge } = await pkcePair();
  // 교환에 쓸 검증값은 10분만 둔다. 로그인 창을 열어 둔 채 방치한 요청은 버린다
  return redirect(db.authorizeUrl(provider, `${url.origin}/api/auth/callback`, challenge), [cookie(COOKIE.pkce, `${verifier}|${next}`, 600)]);
};

// 한 사람이 제공자마다 계정을 따로 갖지 않게, 로그인한 계정에 다른 제공자를 잇는다.
// 이메일이 같으면 Supabase 가 알아서 한 계정으로 묶는다. 여기는 이메일이 다르거나 없는 제공자(카카오)를 위한 길이다
const link = async (url, session, env, db) => {
  const provider = url.searchParams.get('provider') ?? '';
  if (!providersOf(env).includes(provider)) return json({ error: 'provider' }, 400);
  const { verifier, challenge } = await pkcePair();
  const res = await session.call((token) => db.linkUrl(token, provider, `${url.origin}/api/auth/callback`, challenge));
  if (res === null) return redirect('/account/', session.cookies);
  const to = res.ok ? (await res.json().catch(() => null))?.url : null;
  let safe = false;
  try { safe = new URL(to).protocol === 'https:'; } catch {}
  // 이미 다른 계정에 이어진 제공자이거나 Supabase 에서 수동 연결을 켜지 않은 경우다
  if (!safe) return redirect('/account/?link=failed', session.cookies);
  return redirect(to, [...session.cookies, cookie(COOKIE.pkce, `${verifier}|/account/`, 600)]);
};

const callback = async (request, url, db) => {
  const [verifier, next] = (parseCookies(request.headers.get('cookie'))[COOKIE.pkce] ?? '').split('|');
  const back = NEXT.includes(next) ? next : '/try/';
  const forget = cookie(COOKIE.pkce, '', 0);
  const failed = back === '/account/#url-scan' ? '/account/?login=failed#url-scan' : '/account/?login=failed';
  const code = url.searchParams.get('code');
  // 다른 계정에 이미 이어진 제공자를 이으려 하면 제공자에서 돌아올 때 오류가 실려 온다
  if (!code || !verifier) return redirect(url.searchParams.get('error_code') === 'identity_already_exists' ? '/account/?link=taken' : failed, [forget]);
  const res = await db.exchangeCode(code, verifier).catch(() => null);
  const tokens = res?.ok ? await res.json().catch(() => null) : null;
  const cookies = sessionCookies(tokens);
  if (!cookies) return redirect(failed, [forget]);
  // 한 계정은 한 로그인만 쓴다. 방금 한 로그인이 자리를 잡고(DB), 앞선 로그인의 갱신 토큰을 끊는다(Supabase).
  // 둘 중 DB 쪽이 막는 본체다 — 앞선 로그인의 접근 토큰은 만료 전에도 web_ 함수와 기록 읽기에서 거절된다.
  // 서로 기다릴 이유가 없는 두 요청이라 함께 보낸다
  await Promise.all([
    db.rpc(tokens.access_token, 'web_claim_session').catch(() => null),
    db.signOutOthers(tokens.access_token).catch(() => null),
  ]);
  return redirect(back, [forget, ...cookies]);
};

const me = async (session, env) => {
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
  const { login: signedIn, data, displaced } = await session.rpc('web_status', { p_consent: CONSENT_VERSION });
  if (!signedIn) return json({ ...guest, ...(displaced ? { displaced: true } : {}) }, 200, session.cookies);
  if (!data) return json({ error: 'upstream' }, 502, session.cookies);
  return json({ ...shared, user: identityOf(session.access), status: data, features: { zip: true } }, 200, session.cookies);
};

// 같은 isolate에서 동시에 처리하는 주소만 지문으로 표시한다. 다른 요청과 스트림이나 문서를 공유하지 않는다.
const activeScans = new Map();
const reserveScan = async (href) => {
  const key = await sha256Hex(href);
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

// 바깥으로 요청을 보내기 전에 보는 조건. 통과하면 사용량을, 막히면 돌려줄 응답을 준다.
// 한도를 넘긴 계정으로는 바깥에 요청을 보내지 않는다. 실제 차감은 문서를 받은 뒤에 한다 —
// 열리지 않는 주소 때문에 횟수를 잃지 않게 하려는 것이다
const usageOrRefusal = async (session) => {
  const state = await session.rpc('web_status', { p_consent: CONSENT_VERSION });
  if (!state.login) return { refusal: json({ error: 'login' }, 401, session.cookies) };
  if (!state.data) return { refusal: json({ error: 'upstream' }, 502, session.cookies) };
  if (!state.data.consent) return { refusal: json({ error: 'consent' }, 403, session.cookies) };
  if (state.data.used >= state.data.daily && state.data.bonus <= 0) return { refusal: json({ error: 'quota', status: state.data }, 429, session.cookies) };
  return { usage: state.data };
};

const scanUrl = async (request, url, session, browser, outbound) => {
  const body = await readJson(request);
  // 내부 주소는 로그인 여부를 묻기 전에 거른다. 한도를 쓰지도, 바깥으로 요청을 보내지도 않는다
  const checked = checkUrl(body?.url, url.hostname);
  if (!checked.ok) return json({ error: 'blocked', reason: checked.reason }, 400);
  const { refusal } = await usageOrRefusal(session);
  if (refusal) return refusal;

  const slot = await reserveScan(checked.url.href);
  if (!slot) return fetchFailure({ reason: 'render-busy' }, session.cookies);
  try {
    return await scanPublicDocument(checked.url, url.hostname, slot, session, browser, outbound);
  } finally {
    slot.release();
  }
};

const scanPublicDocument = async (target, selfHost, slot, session, browser, outbound) => {
  const initialUrl = new URL(target);
  initialUrl.hash = '';
  const page = await fetchPublic(initialUrl.href, 'page', selfHost, outbound);
  if (!page.ok) return fetchFailure(page, session.cookies);
  let bytes;
  try {
    bytes = new Uint8Array(await new Response(page.body).arrayBuffer());
  } catch (error) {
    const reason = error.message === 'size' ? 'size' : error.name === 'AbortError' || error.name === 'TimeoutError' ? 'timeout' : 'network';
    return fetchFailure({ reason }, session.cookies);
  }
  let final = new URL(page.finalUrl);
  const renderUrl = new URL(final);
  const sameSite = renderUrl.origin === target.origin || (target.protocol === 'http:' && renderUrl.protocol === 'https:' && renderUrl.host === target.host);
  if (!renderUrl.hash && sameSite) renderUrl.hash = target.hash;
  final.hash = '';
  const charset = sniffCharset(bytes, page.charset);
  const dynamic = needsBrowser(decode(bytes, charset), renderUrl);
  if (dynamic) {
    if (!slot.startRendering()) return fetchFailure({ reason: 'render-busy' }, session.cookies);
    const rendered = await renderPublicPage(browser, renderUrl);
    if (!rendered.ok) return fetchFailure(rendered, session.cookies);
    bytes = rendered.bytes;
    if (rendered.finalUrl) {
      const resolved = checkUrl(rendered.finalUrl, selfHost);
      if (!resolved.ok || resolved.url.origin !== final.origin) return fetchFailure({ reason: 'render-incomplete' }, session.cookies);
      final = resolved.url;
      final.hash = '';
    }
  }

  // 본문 수신과 필요한 렌더링이 끝나야 차감한다. DB에는 호스트와 경로만 남긴다.
  const begun = await session.rpc('web_begin_scan', { p_host: final.hostname, p_path: final.pathname.slice(0, 500), p_consent: CONSENT_VERSION });
  if (!begun.data?.ok) {
    if (begun.data?.reason === 'quota') return json({ error: 'quota' }, 429, session.cookies);
    if (begun.data?.reason === 'consent') return json({ error: 'consent' }, 403, session.cookies);
    return json({ error: begun.login ? 'upstream' : 'login' }, begun.login ? 502 : 401, session.cookies);
  }

  // 본문이 바이트라 검사 번호 · 최종 주소 · 사용량은 머리글에 싣는다
  return bytesResponse(bytes, {
    'x-scan-id': begun.data.id,
    'x-final-url': final.href,
    'x-charset': dynamic ? 'utf-8' : page.charset,
    'x-scan-mode': dynamic ? 'rendered' : 'static',
    'x-usage': JSON.stringify(begun.data.status),
  }, session.cookies);
};

const scanAsset = async (request, url, session, outbound) => {
  const body = await readJson(request);
  if (!UUID.test(body?.scan ?? '')) return json({ error: 'invalid' }, 400);
  const checked = checkUrl(body?.url, url.hostname);
  if (!checked.ok) return json({ error: 'blocked', reason: checked.reason }, 400);
  // 스타일시트는 방금 시작한 검사에 딸린 것만, 정해 둔 개수까지 받는다. 세지 않으면 이 길이 아무 CSS 나 받아 주는 대리 서버가 된다
  const used = await session.rpc('web_use_asset', { p_scan: body.scan, p_max: LIMITS.stylesPerScan });
  if (!used.login) return json({ error: 'login' }, 401, session.cookies);
  if (used.data !== true) return json({ error: 'limit' }, 429, session.cookies);
  const sheet = await fetchPublic(checked.url.href, 'style', url.hostname, outbound);
  if (!sheet.ok) return json({ error: 'fetch', reason: sheet.reason, status: sheet.status }, 422, session.cookies);
  return bytesResponse(sheet.body, { 'x-charset': sheet.charset }, session.cookies);
};

// 사이트맵에서 같은 사이트의 페이지 주소를 읽어 준다. 한도는 쓰지 않는다 — 고른 페이지를 검사할 때 한 번씩 쓴다.
// 그래도 아무나 부르는 대리 서버가 되지 않게 주소 검사와 같은 조건(로그인 · 동의 · 남은 횟수)을 본다
const sitemap = async (request, url, session, outbound) => {
  const body = await readJson(request);
  const checked = checkUrl(body?.url, url.hostname);
  if (!checked.ok) return json({ error: 'blocked', reason: checked.reason }, 400);
  const { usage, refusal } = await usageOrRefusal(session);
  if (refusal) return refusal;
  const target = /\.xml$/i.test(checked.url.pathname) ? checked.url : new URL('/sitemap.xml', checked.url.origin);
  const slot = await reserveScan('sitemap:' + target.href);
  if (!slot) return fetchFailure({ reason: 'render-busy' }, session.cookies);
  try {
    const got = await fetchPublic(target.href, 'sitemap', url.hostname, outbound);
    if (!got.ok) return fetchFailure(got.reason === 'type' ? { reason: 'sitemap-type' } : got, session.cookies);
    let text;
    try {
      text = decode(new Uint8Array(await new Response(got.body).arrayBuffer()), got.charset || 'utf-8');
    } catch {
      return fetchFailure({ reason: 'size' }, session.cookies);
    }
    if (/<sitemapindex[\s>]/i.test(text)) return fetchFailure({ reason: 'sitemap-index' }, session.cookies);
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
    if (!pages.length) return fetchFailure({ reason: 'sitemap-empty' }, session.cookies);
    return json({ pages, total, max: SITEMAP.pages, left: Math.max(0, usage.daily - usage.used) + usage.bonus }, 200, session.cookies);
  } finally {
    slot.release();
  }
};

// 링크와 키로 쓰는 무작위 값. 32바이트라 맞혀 볼 수 없다. DB 에는 지문만 보낸다
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// 로그인 없이 부르는 DB 함수. 공개 키로 부른다. 실패는 null 로 모은다
const publicRpc = async (db, name, args) => {
  const res = await db.rpc(undefined, name, args).catch(() => null);
  if (!res?.ok) return { ok: false };
  return { ok: true, data: await res.json().catch(() => null) };
};

// 로그인이 필요한 길이 DB 함수 하나를 부른다. after 가 없으면 결과를 그대로 돌려준다
const callDbFunction = async (session, name, args, after) => {
  const result = await session.rpc(name, args);
  if (!result.login) return json({ error: 'login' }, 401, session.cookies);
  if (result.data === null) return json({ error: 'upstream' }, 502, session.cookies);
  return after ? after(result.data) : json({ ok: true, result: result.data }, 200, session.cookies);
};

// DB 함수가 만들기를 거절했다. 개수 한도를 넘은 것과 받을 수 없는 값을 구별해 답한다
const refused = (made, session) => (made.reason === 'limit' ? json({ error: 'limit' }, 429, session.cookies) : json({ error: 'invalid' }, 400, session.cookies));

// 공유 링크를 만든다. 받은 결과를 그대로 두지 않고 싣기로 한 칸만 다시 골라 담는다(frontend-vanilla-js/lib/share-shape.js)
const createShare = async (body, session) => {
  const report = slimReport(body.report);
  if (!report || !SHARE.days.includes(body.days)) return json({ error: 'invalid' }, 400);
  if (storedLength(report) > SHARE_MAX_BYTES) return json({ error: 'size' }, 413);
  const token = randomToken();
  return callDbFunction(session, 'web_share_create', {
    p_hash: await sha256Hex(token), p_title: report.source, p_score: scoreOf(body.score), p_report: report, p_days: body.days, p_consent: SHARE_CONSENT_VERSION,
  }, (made) => {
    if (made.reason === 'consent') return json({ error: 'consent' }, 403, session.cookies);
    // 링크의 값은 이 응답에서 한 번만 나간다. 서버에는 지문만 남아 다시 보여 줄 수 없다
    return made.ok ? json({ ok: true, id: made.id, token, expiresAt: made.expiresAt }, 200, session.cookies) : refused(made, session);
  });
};

const readShare = async (url, db) => {
  const token = url.searchParams.get('t') ?? '';
  // 값의 꼴이 아니면 DB 를 부르지 않는다
  if (!TOKEN.test(token)) return json({ error: 'invalid' }, 400);
  const got = await publicRpc(db, 'web_shared', { p_hash: await sha256Hex(token) });
  if (!got.ok) return json({ error: 'upstream' }, 502);
  // 없는 링크와 기간이 지난 링크는 구별하지 않는다
  if (!got.data?.report) return json({ error: 'not_found' }, 404);
  return json({ title: got.data.title, score: got.data.score, report: got.data.report, createdAt: got.data.createdAt, expiresAt: got.data.expiresAt });
};

// README 에 붙이는 배지. 공개되는 주소라 링크의 값이 아니라 줄 번호로 찾고 점수만 쓴다.
// 없는 번호와 기간이 지난 링크도 그림으로 답한다 — 깨진 그림 대신 "점수 없음" 이 보인다
const shareBadge = async (url, db) => {
  const id = url.searchParams.get('id') ?? '';
  const got = UUID.test(id) ? await publicRpc(db, 'web_share_score', { p_id: id }) : { ok: true, data: null };
  const score = got.ok ? scoreOf(got.data?.score) : null;
  return new Response(badgeSvg(score, gradeOf(score)), {
    status: got.ok ? 200 : 502,
    headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': got.ok ? 'public, max-age=3600' : 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" },
  });
};

const createKey = async (body, session) => {
  const name = typeof body.name === 'string' ? [...body.name.replace(/[\u0000-\u001f\u007f]/g, '').trim()].slice(0, 60).join('') : '';
  if (!name) return json({ error: 'invalid' }, 400);
  const key = 'al_' + randomToken();
  // 키는 이 응답에서 한 번만 나간다
  return callDbFunction(session, 'web_key_create', { p_name: name, p_prefix: key.slice(0, 9), p_hash: await sha256Hex(key) },
    (made) => (made.ok ? json({ ok: true, id: made.id, key }, 200, session.cookies) : refused(made, session)));
};

// 키로 부르는 길. 쿠키를 보지 않으므로 다른 출처의 스크립트가 불러도 로그인한 사람의 권한이 실리지 않는다
const KEY = /^Bearer (al_[A-Za-z0-9_-]{43})$/;
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const answerByKey = async (request, url, db) => {
  const key = KEY.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!key) return json({ error: 'key' }, 401);
  const path = url.pathname;
  let colors = null;
  if (path === '/api/v1/contrast') {
    colors = [url.searchParams.get('fg') ?? '', url.searchParams.get('bg') ?? ''];
    // 잘못된 입력에는 호출 수를 쓰지 않는다
    if (!colors.every((c) => HEX_COLOR.test(c))) return json({ error: 'invalid' }, 400);
  }
  const got = await publicRpc(db, 'web_key_call', { p_hash: await sha256Hex(key), p_what: path === '/api/v1/scans' ? 'scans' : 'usage' });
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
// 조각 하나의 글자 수 한도. DB 함수의 한도와 같다(lib/plans.js 의 CHUNK_BYTES 가 base64 로 늘어도 이 안이다)
const CHUNK_CHARS = 400_000;
const SEQ = /^(0|[1-9]\d{0,3})$/;

// 로그인한 사람의 목록을 읽는다. 무엇이 본인 것인지는 RLS 가 가른다
const list = async (session, name, query, more = {}) => {
  const res = await session.select(query);
  if (res === null) return json({ error: 'login' }, 401, session.cookies);
  if (!res.ok) return json({ error: 'upstream' }, 502, session.cookies);
  return json({ ...more, [name]: await res.json() }, 200, session.cookies);
};

const LISTS = {
  '/api/history': ['scans', 'web_url_scans?select=id,host,path,at,summary&order=at.desc&limit=100'],
  '/api/shares': ['shares', 'web_shares?select=id,title,score,created_at,expires_at&order=created_at.desc&limit=20'],
  '/api/watches': ['watches', 'web_watches?select=id,host,path,created_at,last_at,last_score,prev_score&order=created_at.desc&limit=20'],
};

// 저장한 파일 검사의 목록과 용량. 원본은 싣지 않는다
const files = async (session) => {
  const state = await session.rpc('web_file_status', { p_consent: FILE_CONSENT_VERSION });
  if (!state.login) return json({ error: 'login', ...(state.displaced ? { reason: 'displaced' } : {}) }, 401, session.cookies);
  if (!state.data) return json({ error: 'upstream' }, 502, session.cookies);
  return list(session, 'files', 'web_file_scans?select=id,kind,name,bytes,pages,at,summary,keep,sealed&order=at.desc&limit=100', { status: state.data });
};

// 원본 한 조각을 올린다. 본문은 base64 글자뿐이어야 한다 — 그대로 DB 함수의 인자가 된다.
// 서버는 원본을 풀지도 해석하지도 않는다. 크기 · 순서 · 형식의 확인은 DB 함수가 한다(backend-cloudflare-workers/supabase/web-files.sql)
const putChunk = async (request, url, session) => {
  const id = url.searchParams.get('id') ?? '';
  const seq = url.searchParams.get('seq') ?? '';
  if (!UUID.test(id) || !SEQ.test(seq)) return json({ error: 'invalid' }, 400);
  // 머리글이 알린 크기로 먼저 거른다. 넘는 본문은 읽지 않는다
  if (Number(request.headers.get('content-length') ?? 0) > CHUNK_CHARS) return json({ error: 'size' }, 413);
  const data = await request.text();
  if (!data || data.length > CHUNK_CHARS || !BASE64.test(data)) return json({ error: 'invalid' }, 400);
  return callDbFunction(session, 'web_put_chunk', { p_id: id, p_seq: Number(seq), p_data: data });
};

const getChunk = async (url, session) => {
  const id = url.searchParams.get('id') ?? '';
  const seq = url.searchParams.get('seq') ?? '';
  if (!UUID.test(id) || !SEQ.test(seq)) return json({ error: 'invalid' }, 400);
  const got = await session.rpc('web_file_chunk', { p_id: id, p_seq: Number(seq), p_size: CHUNK_BYTES });
  if (!got.login) return json({ error: 'login' }, 401, session.cookies);
  // 없는 기록 · 남의 기록 · 원본을 두지 않은 기록은 구별하지 않고 없다고 답한다
  if (typeof got.data !== 'string') return json({ error: 'not_found' }, 404, session.cookies);
  return json({ data: got.data }, 200, session.cookies);
};

// 번호를 주면 그 한 건을, 주지 않으면 본인 것을 모두 지우는 길과 그 DB 함수
const REMOVERS = {
  '/api/shares/delete': 'web_share_delete',
  '/api/watches/remove': 'web_watch_remove',
  '/api/files/delete': 'web_delete_files',
  '/api/history/delete': 'web_delete_scans',
};
// 번호 한 건이 꼭 있어야 하는 길과 그 DB 함수
const BY_ID = { '/api/keys/revoke': 'web_key_revoke', '/api/files/seal': 'web_seal_file' };

const read = async (request, url, env, db) => {
  const path = url.pathname;
  if (path === '/api/v1/usage' || path === '/api/v1/scans' || path === '/api/v1/contrast') return answerByKey(request, url, db);
  if (path === '/api/share') return readShare(url, db);
  if (path === '/api/share/badge') return shareBadge(url, db);
  if (path === '/api/auth/login') return login(url, env, db);
  if (path === '/api/auth/callback') return callback(request, url, db);
  const session = openSession(request, db);
  if (path === '/api/auth/link') return link(url, session, env, db);
  if (path === '/api/me') return me(session, env);
  if (path === '/api/files') return files(session);
  if (path === '/api/files/chunk') return getChunk(url, session);
  if (path in LISTS) return list(session, ...LISTS[path]);
  if (path === '/api/keys') return callDbFunction(session, 'web_keys', {}, (data) => json(data, 200, session.cookies));
  if (path === '/api/admin/stats') {
    // 운영자가 아니면 DB 가 null 을 준다. 로그인하지 않은 요청과 구별하지 않고 없는 길처럼 답한다 — 이 길이 있는지도 알리지 않는다
    const stats = await session.rpc('web_admin_stats', { p_days: ADMIN_DAYS });
    if (!stats.login || !stats.data) return json({ error: 'not_found' }, 404, session.cookies);
    // 방문자 수 · 접속 환경 · 기능 사용은 따로 받는다. web-visitors.sql 을 적용하지 않은 DB 에서는 비어 있고 앞의 수치만 나간다
    const more = await session.rpc('web_admin_insights', { p_days: ADMIN_DAYS }).catch(() => null);
    const insights = more?.data && typeof more.data === 'object' ? more.data : {};
    // 운영 현황을 연 브라우저를 운영자로 적어 둔다. 이 브라우저의 조회는 그 뒤로 방문에 섞이지 않는다
    const mark = countingOn(env.VISITOR_COUNT_FROM, kstDay(Date.now())) ? [seenCookie(OPERATOR)] : [];
    return json({ stats: { ...insights, ...stats.data } }, 200, [...session.cookies, ...mark]);
  }
  return json({ error: 'not_found' }, 404);
};

const write = async (request, url, env, db, outbound) => {
  const path = url.pathname;
  const session = openSession(request, db);
  if (path === '/api/scan-url') return scanUrl(request, url, session, env.BROWSER, outbound);
  if (path === '/api/scan-asset') return scanAsset(request, url, session, outbound);
  if (path === '/api/sitemap') return sitemap(request, url, session, outbound);
  if (path === '/api/files/chunk') return putChunk(request, url, session);
  if (path === '/api/auth/logout') {
    if (session.access) await db.signOut(session.access).catch(() => {});
    return json({ ok: true }, 200, clearCookies());
  }
  const body = await readJson(request);
  if (!body) return json({ error: 'invalid' }, 400);
  if (path in REMOVERS) {
    if (body.id !== undefined && !UUID.test(body.id)) return json({ error: 'invalid' }, 400);
    return callDbFunction(session, REMOVERS[path], { p_id: body.id ?? null });
  }
  if (path in BY_ID) {
    if (!UUID.test(body.id ?? '')) return json({ error: 'invalid' }, 400);
    return callDbFunction(session, BY_ID[path], { p_id: body.id });
  }
  if (path === '/api/consent') {
    // 지금 판이 아닌 동의는 받지 않는다. 옛 화면이 보낸 동의로 새 조건에 동의한 것이 되면 안 된다
    if (![CONSENT_VERSION, FILE_CONSENT_VERSION, SHARE_CONSENT_VERSION].includes(body.version)) return json({ error: 'version' }, 409);
    return callDbFunction(session, 'web_agree', { p_version: body.version });
  }
  if (path === '/api/scan-finish') {
    if (!UUID.test(body.scan ?? '')) return json({ error: 'invalid' }, 400);
    // 재검사 목록에 있는 주소였으면 앞 점수와 이번 점수를 함께 돌려준다. 이 조회가 실패해도 검사는 마친 것이다
    return callDbFunction(session, 'web_finish_scan', { p_scan: body.scan, p_summary: summaryOf(body.summary) }, async (saved) => {
      const watch = saved === true ? (await session.rpc('web_watch_record', { p_scan: body.scan })).data : null;
      return json({ ok: true, result: saved, ...(watch ? { watch } : {}) }, 200, session.cookies);
    });
  }
  if (path === '/api/shares/create') return createShare(body, session);
  if (path === '/api/keys/create') return createKey(body, session);
  if (path === '/api/watches/add') {
    const host = typeof body.host === 'string' ? body.host.toLowerCase() : '';
    const where = typeof body.path === 'string' ? body.path : '';
    // 기록과 같은 꼴(호스트와 경로)만 받는다. 질의 문자열과 해시는 받지 않는다
    if (!HOST.test(host) || !where.startsWith('/') || where.length > 500 || /[?#\s]/.test(where)) return json({ error: 'invalid' }, 400);
    return callDbFunction(session, 'web_watch_add', { p_host: host, p_path: where },
      (added) => (added.ok ? json({ ok: true, id: added.id }, 200, session.cookies) : refused(added, session)));
  }
  if (path === '/api/files/begin') {
    const name = fileName(body.name);
    if ((body.kind !== 'zip' && body.kind !== 'html') || !name || !Number.isInteger(body.bytes) || body.bytes < 1) return json({ error: 'invalid' }, 400);
    const pages = count(body.pages);
    return callDbFunction(session, 'web_begin_file', {
      p_kind: body.kind, p_name: name, p_bytes: body.bytes, p_pages: Math.min(pages, 1000),
      p_summary: { ...summaryOf(body.summary), pages }, p_consent: FILE_CONSENT_VERSION,
    });
  }
  if (path === '/api/account/delete') {
    // 되돌릴 수 없는 일이라 화면이 확인 문구를 그대로 보내야 한다. 잘못 눌린 요청 한 번으로 지워지지 않게 한다
    if (body.confirm !== 'delete') return json({ error: 'confirm' }, 400);
    return callDbFunction(session, 'web_delete_account', {}, () => json({ ok: true }, 200, clearCookies()));
  }
  return json({ error: 'not_found' }, 404);
};

const api = (request, url, env, db, outbound) => {
  if (!db) return url.pathname === '/api/me' && request.method === 'GET' ? json({ configured: false }) : json({ error: 'unconfigured' }, 503);
  if (request.method === 'GET') return read(request, url, env, db);
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  // 쿠키로 로그인을 확인하므로 다른 사이트가 대신 보낸 요청을 막는다. SameSite 에 더해 출처를 직접 본다
  if (request.headers.get('origin') !== url.origin) return json({ error: 'origin' }, 403);
  return write(request, url, env, db, outbound);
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

// 화면 언어. 주소는 언어와 상관없이 하나이고, 고른 언어는 쿠키에 둔다. 처음 보이는 언어(SITE_LANG)의 화면은 자산의 / 아래에,
// 다른 언어의 화면은 /<언어>/ 아래에 있다. SITE_LANG 이 비어 있으면 언어를 고르지 않고 자산을 그대로 낸다
const LANGS = ['en', 'ko'];
const LANG_COOKIE = 'a11y-lens-lang';
const reading = (request) => request.method === 'GET' || request.method === 'HEAD';

// 언어 이름을 단 옛 주소(/ko/try/ · /en/try/)로 오면 같은 화면의 주소로 옮긴다
const unprefixed = (request, url, env) => {
  if (!reading(request) || !LANGS.includes(env.SITE_LANG)) return null;
  const code = LANGS.find((each) => url.pathname.startsWith(`/${each}/`));
  return code ? url.pathname.slice(code.length + 1) + url.search : null;
};

// 언어 전환 링크(?lang=ko)를 받으면 고른 언어를 쿠키에 적고 같은 주소로 돌려보낸다. 스크립트도 지울 수 있게 HttpOnly 를 붙이지 않는다
const chosen = (request, url, env) => {
  const code = url.searchParams.get('lang');
  if (!reading(request) || !LANGS.includes(env.SITE_LANG) || !LANGS.includes(code)) return null;
  const clean = new URL(url);
  clean.searchParams.delete('lang');
  return new Response(null, { status: 302, headers: { location: clean.pathname + clean.search, 'set-cookie': `${LANG_COOKIE}=${code}; Path=/; Secure; SameSite=Lax; Max-Age=31536000`, 'cache-control': 'no-store' } });
};

// 없는 주소의 안내 화면도 고른 언어로 낸다. 자산 설정(not_found_handling)은 쿠키를 모르고 처음 보이는 언어의 안내만 주므로 여기서 고른다.
// 화면을 여는 요청에만 답하고, 스크립트나 그림을 찾는 요청에는 빈 404 를 그대로 둔다
const missing = async (request, url, env, code, found) => {
  if (found.status !== 404 || !reading(request) || !(request.headers.get('accept') ?? '').includes('text/html')) return found;
  const other = LANGS.includes(env.SITE_LANG) && LANGS.includes(code) && code !== env.SITE_LANG;
  const guide = await env.ASSETS.fetch(new Request(new URL(other ? `/${code}/404` : '/404', url), { headers: request.headers }));
  if (guide.status !== 200) return found;
  return new Response(guide.body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', vary: 'Cookie', 'cache-control': 'private, no-cache' } });
};

// 화면을 고른 언어의 것으로 낸다. 같은 주소가 언어에 따라 달리 나가므로 중간 저장소가 섞어 쓰지 않게 알린다
const page = async (request, url, env) => {
  const code = parseCookies(request.headers.get('cookie'))[LANG_COOKIE];
  if (!reading(request) || !LANGS.includes(env.SITE_LANG) || !url.pathname.endsWith('/')) return missing(request, url, env, code, await env.ASSETS.fetch(request));
  const other = LANGS.includes(code) && code !== env.SITE_LANG;
  const found = await env.ASSETS.fetch(other ? new Request(new URL(`/${code}${url.pathname}`, url), request) : request);
  if (found.status === 404) return missing(request, url, env, code, found);
  const headers = new Headers(found.headers);
  headers.append('vary', 'Cookie');
  headers.set('cache-control', 'private, no-cache');
  return new Response(found.body, { status: found.status, headers });
};

// outbound 는 바깥(Supabase · DNS · 검사 대상)으로 나가는 fetch 다. 시험은 여기에 가짜를 끼운다.
// waitUntil 은 응답을 보낸 뒤에도 끝까지 돌릴 일을 맡긴다(Workers 의 ctx.waitUntil)
export const handle = async (request, env, { fetch: outbound = fetch, waitUntil } = {}) => {
  const url = new URL(request.url);
  const moved = movedTo(request, url, env) ?? unprefixed(request, url, env);
  if (moved) return new Response(null, { status: 301, headers: { location: moved, 'cache-control': 'public, max-age=3600' } });
  const db = configured(env) ? supabase(env, outbound) : null;
  if (!url.pathname.startsWith('/api/')) {
    const switched = chosen(request, url, env);
    if (switched) return switched;
  }
  if (url.pathname.startsWith('/api/')) {
    try {
      return await api(request, url, env, db, outbound);
    } catch {
      // 실패한 이유를 응답에 싣지 않는다. 주소·토큰이 섞여 나갈 수 있다
      return json({ error: 'server' }, 500);
    }
  }
  // 화면 요청은 그대로 자산이 답한다. 집계는 응답을 기다리게 하지 않고, 실패해도 화면에는 영향이 없다
  const visit = db ? visitOf(request, url, Date.now(), env.VISITOR_COUNT_FROM) : null;
  if (!visit) return page(request, url, env);
  // 맡길 곳(waitUntil)이 없어도 집계는 시작한다
  const counted = countVisit(db, visit).catch(() => null);
  waitUntil?.(counted);
  const shown = await page(request, url, env);
  if (!visit.cookie) return shown;
  // 마지막으로 온 날짜를 적어 보낸다. 쿠키가 붙은 응답을 중간 저장소가 다른 사람에게 주지 않게 한다
  const headers = new Headers(shown.headers);
  headers.append('set-cookie', visit.cookie);
  headers.set('cache-control', 'private, no-cache');
  return new Response(shown.body, { status: shown.status, headers });
};

// 조회 한 번과 그날의 합계(방문자 · 접속 환경 · 로봇)를 함께 올린다.
// web-visitors.sql 을 적용하지 않은 DB 에는 새 함수가 없다. 그때는 예전 함수로 조회만 센다
const countVisit = async (db, visit) => {
  if (!visit.facets) return void (await db.rpc(undefined, 'web_count_visit', { p_path: visit.path, p_source: visit.source }));
  const counted = await db.rpc(undefined, 'web_count_view', { p_path: visit.path, p_source: visit.source, p_facets: visit.facets });
  if (counted.ok || counted.status !== 404 || !visit.path) return;
  await db.rpc(undefined, 'web_count_visit', { p_path: visit.path, p_source: visit.source });
};

export default { fetch: (request, env, ctx) => handle(request, env, { waitUntil: (promise) => ctx.waitUntil(promise) }) };
