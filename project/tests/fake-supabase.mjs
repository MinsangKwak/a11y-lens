'use strict';
// 시험용 가짜 바깥 세상 — Supabase, DNS, 검사 대상 사이트. Worker 가 내보내는 요청을 전부 여기서 받는다.
// 한도 · 격리의 진짜 판단은 backend-cloudflare-workers/supabase/web.sql 에 있고 backend-cloudflare-workers/supabase/test/web.test.sql 이 본다. 여기는 그 함수들의 응답 모양만 흉내 낸다

import { API, FILES, FREE, SHARE, WATCHES } from '../../backend-cloudflare-workers/lib/plans.js';

export const SUPABASE = 'https://fake.supabase.co';
export const ENV = { SUPABASE_URL: SUPABASE, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', AUTH_PROVIDERS: 'github,google,kakao' };

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

export const createWorld = () => {
  // 토큰 → 계정. 만료시킨 토큰은 여기서 지운다
  const tokens = new Map();
  const refreshes = new Map();
  const users = new Map();
  let serial = 0;
  const world = {
    // 이름 → DNS 응답. 적지 않은 이름은 없는 이름이다
    dns: new Map([['site.example.com', ['93.184.216.34']]]),
    // 주소 → 응답을 만드는 함수
    pages: new Map(),
    // 바깥으로 나간 요청의 기록
    calls: [],
    dnsDown: false,
    // 센 방문. 경로 · 유입 표시별 횟수
    visits: [],
    // 날짜별 합계(방문자 · 접속 환경 · 로봇). '갈래:이름' → 횟수
    facets: new Map(),
    // true 면 web-visitors.sql 을 적용하지 않은 DB 처럼 새 함수가 없다
    legacy: false,
    scans: () => [...users.values()].flatMap((u) => u.scans),
    // 공유 링크의 만료를 시험하려고 시계를 바꿀 수 있게 한다
    now: () => Date.now(),
    user: (email) => users.get(email),
  };

  // sid 는 로그인 한 번의 번호다. 갱신해도 같은 번호를 이어 쓴다
  const sidOf = new Map();
  const issue = (email, sid) => {
    serial += 1;
    if (!users.has(email)) users.set(email, { email, consents: new Set(), used: 0, bonus: 0, scans: [], files: [], shares: [], keys: [], watches: [], gone: false, providers: ['github'], current: null });
    const session = sid ?? serial;
    const access = `h.${b64({ email, sub: email, n: serial, session_id: session, app_metadata: { providers: users.get(email).providers } })}.s`;
    const refresh = `rt-${serial}`;
    tokens.set(access, email);
    refreshes.set(refresh, email);
    sidOf.set(access, session);
    sidOf.set(refresh, session);
    return { access_token: access, refresh_token: refresh, expires_in: 3600 };
  };
  // 로그인을 마치고 자리까지 잡은 상태. Worker 의 callback 이 하는 일을 건너뛴 지름길이다
  world.signIn = (email = 'tester@example.com') => {
    const made = issue(email);
    users.get(email).current = sidOf.get(made.access_token);
    return made;
  };
  world.expire = (access) => tokens.delete(access);

  const status = (u, consent) => ({ plan: 'free', daily: FREE.dailyScans, used: u.used, bonus: u.bonus, stored: u.scans.length, storedLimit: FREE.storedScans, retentionDays: FREE.retentionDays, consent: u.consents.has(consent) });

  const fileStatus = (u, consent) => ({ consent: u.consents.has(consent), usedBytes: u.files.filter((f) => f.keep).reduce((n, f) => n + f.bytes, 0), storageBytes: FILES.storageBytes, fileBytes: FILES.fileBytes, count: u.files.length, countLimit: FREE.storedScans, retentionDays: FREE.retentionDays });

  const functions = {
    web_status: (u, a) => status(u, a.p_consent),
    web_agree: (u, a) => { u.consents.add(a.p_version); return true; },
    web_begin_scan: (u, a) => {
      if (!u.consents.has(a.p_consent)) return { ok: false, reason: 'consent' };
      if (u.used >= FREE.dailyScans) {
        if (u.bonus <= 0) return { ok: false, reason: 'quota' };
        u.bonus -= 1;
      } else {
        u.used += 1;
      }
      serial += 1;
      const scan = { id: `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`, host: a.p_host, path: a.p_path, at: new Date().toISOString(), assets: 0, summary: null };
      u.scans.unshift(scan);
      u.scans.length = Math.min(u.scans.length, FREE.storedScans);
      return { ok: true, id: scan.id, status: status(u, a.p_consent) };
    },
    web_use_asset: (u, a) => {
      const scan = u.scans.find((s) => s.id === a.p_scan);
      if (!scan || scan.assets >= a.p_max) return false;
      scan.assets += 1;
      return true;
    },
    web_finish_scan: (u, a) => {
      const scan = u.scans.find((s) => s.id === a.p_scan);
      if (!scan || scan.summary) return false;
      scan.summary = a.p_summary;
      return true;
    },
    web_delete_scans: (u, a) => {
      const before = u.scans.length;
      u.scans = u.scans.filter((s) => a.p_id && s.id !== a.p_id);
      return before - u.scans.length;
    },
    web_file_status: (u, a) => fileStatus(u, a.p_consent),
    web_begin_file: (u, a) => {
      if (!u.consents.has(a.p_consent)) return { ok: false, reason: 'consent' };
      const used = u.files.filter((f) => f.keep).reduce((n, f) => n + f.bytes, 0);
      const why = a.p_bytes > FILES.fileBytes ? 'size' : used + a.p_bytes > FILES.storageBytes ? 'storage' : null;
      serial += 1;
      const file = { id: `00000000-0000-4000-9000-${String(serial).padStart(12, '0')}`, kind: a.p_kind, name: a.p_name, bytes: a.p_bytes, pages: a.p_pages, at: new Date().toISOString(), summary: a.p_summary, keep: !why, sealed: false, chunks: 0, source: Buffer.alloc(0) };
      u.files.unshift(file);
      return { ok: true, id: file.id, store: !why, why, status: fileStatus(u, a.p_consent) };
    },
    web_put_chunk: (u, a) => {
      const file = u.files.find((f) => f.id === a.p_id);
      const piece = Buffer.from(a.p_data, 'base64');
      if (!file || !file.keep || file.sealed || file.chunks !== a.p_seq || file.source.length + piece.length > file.bytes) return false;
      file.source = Buffer.concat([file.source, piece]);
      file.chunks += 1;
      return true;
    },
    web_seal_file: (u, a) => {
      const file = u.files.find((f) => f.id === a.p_id);
      if (!file || !file.keep || file.sealed) return false;
      const good = file.kind === 'zip' ? file.source.subarray(0, 2).toString() === 'PK' : !file.source.includes(0);
      if (file.source.length !== file.bytes || !good) {
        file.keep = false;
        file.source = Buffer.alloc(0);
        return false;
      }
      file.sealed = true;
      return true;
    },
    web_file_chunk: (u, a) => {
      const file = u.files.find((f) => f.id === a.p_id);
      return file?.sealed ? file.source.subarray(a.p_seq * a.p_size, (a.p_seq + 1) * a.p_size).toString('base64') : null;
    },
    web_delete_files: (u, a) => {
      const before = u.files.length;
      u.files = u.files.filter((f) => a.p_id && f.id !== a.p_id);
      return before - u.files.length;
    },
    // 운영자가 아니면 null 이다(backend-cloudflare-workers/supabase/web-visitors.sql 의 web_admin_insights)
    web_admin_insights: (u) => {
      if (!u.admin || world.legacy) return null;
      const hit = (name) => world.facets.get(name) ?? 0;
      const facets = {};
      for (const [name, hits] of world.facets) {
        const [kind, key] = name.split(':');
        if (kind !== 'visitor' && kind !== 'internal') (facets[kind] ??= []).push({ key, hits });
      }
      return {
        visitors: hit('visitor:day'), visitorsToday: hit('visitor:day'), visitorsWeek: hit('visitor:week'), visitorsMonth: hit('visitor:month'),
        visitorsNew: hit('visitor:new'), visitorsBack: hit('visitor:back'), untracked: hit('visitor:untracked'), internalViews: hit('internal:view'),
        visitorsSince: '2026-11-30', visitorsByDay: [{ day: '2026-11-30', visitors: hit('visitor:day'), fresh: hit('visitor:new') }], visitorsByWeek: [{ week: '2026-11-30', visitors: hit('visitor:week') }],
        facets, providers: [{ key: 'github', hits: users.size }], activeAccounts: 0, shares: 0, apiKeys: 0, apiCalls: 0, watches: 0,
      };
    },
    // 운영자가 아니면 null 이다(backend-cloudflare-workers/supabase/web-admin.sql 의 web_admin_stats)
    web_admin_stats: (u, a) => {
      if (!u.admin) return null;
      const sum = (rows) => rows.reduce((n, v) => n + v.hits, 0);
      const group = (key, rows) => [...rows.reduce((m, v) => m.set(v[key], (m.get(v[key]) ?? 0) + v.hits), new Map())].map(([name, hits]) => ({ [key]: name, hits })).sort((x, y) => y.hits - x.hits);
      const outside = world.visits.filter((v) => v.source !== 'internal');
      return {
        today: '2026-11-30', days: a.p_days, accounts: users.size, accountsNew: users.size,
        urlScans: world.scans().length, fileScans: [...users.values()].reduce((n, x) => n + x.files.length, 0), scansWeek: [...users.values()].reduce((n, x) => n + x.used, 0), storedBytes: 0,
        views: sum(world.visits), entries: sum(outside),
        byDay: [{ day: '2026-11-29', views: 0, entries: 0 }, { day: '2026-11-30', views: sum(world.visits), entries: sum(outside) }],
        scans: world.scans().length, files: 0,
        byWeek: [{ week: '2026-11-23', views: 0, entries: 0, signups: 0, scans: 0, files: 0 }, { week: '2026-11-30', views: sum(world.visits), entries: sum(outside), signups: users.size, scans: world.scans().length, files: 0 }],
        bySource: group('source', outside), byPath: group('path', world.visits),
        jobs: [{ name: 'web-retention', active: true, last: '2026-11-29T18:17:00Z', status: 'succeeded' }],
      };
    },
    web_share_create: (u, a) => {
      if (!u.consents.has(a.p_consent)) return { ok: false, reason: 'consent' };
      if (!/^[0-9a-f]{64}$/.test(a.p_hash) || !SHARE.days.includes(a.p_days) || JSON.stringify(a.p_report).length > 60000) return { ok: false, reason: 'invalid' };
      u.shares = u.shares.filter((x) => Date.parse(x.expires_at) > world.now());
      if (u.shares.length >= SHARE.active) return { ok: false, reason: 'limit' };
      serial += 1;
      const share = { id: `00000000-0000-4000-a000-${String(serial).padStart(12, '0')}`, token_hash: a.p_hash, title: a.p_title, score: a.p_score, report: a.p_report, created_at: new Date(world.now()).toISOString(), expires_at: new Date(world.now() + a.p_days * 86400000).toISOString() };
      u.shares.unshift(share);
      return { ok: true, id: share.id, expiresAt: share.expires_at };
    },
    web_share_delete: (u, a) => {
      const before = u.shares.length;
      u.shares = u.shares.filter((x) => a.p_id && x.id !== a.p_id);
      return before - u.shares.length;
    },
    web_keys: (u) => ({ daily: API.dailyCalls, keys: u.keys.map(({ key_hash, calls, ...k }) => ({ ...k, today: calls })) }),
    web_key_create: (u, a) => {
      if (u.keys.filter((k) => !k.revoked).length >= API.keys) return { ok: false, reason: 'limit' };
      serial += 1;
      const key = { id: `00000000-0000-4000-b000-${String(serial).padStart(12, '0')}`, name: a.p_name, prefix: a.p_prefix, key_hash: a.p_hash, createdAt: new Date().toISOString(), lastUsedAt: null, revoked: false, calls: 0 };
      u.keys.unshift(key);
      return { ok: true, id: key.id };
    },
    web_key_revoke: (u, a) => {
      const key = u.keys.find((k) => k.id === a.p_id && !k.revoked);
      if (key) key.revoked = true;
      return Boolean(key);
    },
    web_watch_add: (u, a) => {
      const same = u.watches.find((w) => w.host === a.p_host && w.path === a.p_path);
      if (same) return { ok: true, id: same.id };
      if (u.watches.length >= WATCHES.max) return { ok: false, reason: 'limit' };
      serial += 1;
      const last = u.scans.find((x) => x.host === a.p_host && x.path === a.p_path && x.summary);
      const watch = { id: `00000000-0000-4000-c000-${String(serial).padStart(12, '0')}`, host: a.p_host, path: a.p_path, created_at: new Date().toISOString(), last_at: last?.at ?? null, last_score: last?.summary.score ?? null, prev_score: null };
      u.watches.unshift(watch);
      return { ok: true, id: watch.id };
    },
    web_watch_remove: (u, a) => {
      const before = u.watches.length;
      u.watches = u.watches.filter((w) => a.p_id && w.id !== a.p_id);
      return before - u.watches.length;
    },
    web_watch_record: (u, a) => {
      const scan = u.scans.find((x) => x.id === a.p_scan && x.summary);
      const watch = scan && u.watches.find((w) => w.host === scan.host && w.path === scan.path);
      if (!watch || watch.last_at === scan.at) return null;
      const previous = watch.last_score;
      Object.assign(watch, { prev_score: previous, last_score: scan.summary.score ?? null, last_at: scan.at });
      return { previous, score: watch.last_score };
    },
    web_delete_account: (u) => {
      users.delete(u.email);
      for (const [t, e] of tokens) if (e === u.email) tokens.delete(t);
      return true;
    },
  };

  // 로그인 없이 부르는 함수. 링크와 키는 지문으로만 찾는다
  const open = {
    web_shared: (a) => {
      const share = [...users.values()].flatMap((u) => u.shares).find((x) => x.token_hash === a.p_hash && Date.parse(x.expires_at) > world.now());
      return share ? { title: share.title, score: share.score, report: share.report, createdAt: share.created_at, expiresAt: share.expires_at } : null;
    },
    web_share_score: (a) => {
      const share = [...users.values()].flatMap((u) => u.shares).find((x) => x.id === a.p_id && Date.parse(x.expires_at) > world.now());
      return share ? { score: share.score } : null;
    },
    web_key_call: (a) => {
      const owner = [...users.values()].find((u) => u.keys.some((k) => k.key_hash === a.p_hash && !k.revoked));
      const key = owner?.keys.find((k) => k.key_hash === a.p_hash);
      if (!key) return { ok: false, reason: 'key' };
      if (key.calls >= API.dailyCalls) return { ok: false, reason: 'quota', daily: API.dailyCalls };
      key.calls += 1;
      key.lastUsedAt = new Date().toISOString();
      return { ok: true, used: key.calls, daily: API.dailyCalls, ...(a.p_what === 'scans' ? { scans: owner.scans.filter((x) => x.summary).map(({ host, path, at, summary }) => ({ host, path, at, summary })) } : {}) };
    },
  };

  const supabase = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : {};
    if (init.headers.apikey !== ENV.SUPABASE_PUBLISHABLE_KEY) return reply({ message: 'no api key' }, 401);
    if (url.pathname === '/auth/v1/token') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'pkce') return body.auth_code === 'good' && body.code_verifier ? reply(issue('tester@example.com')) : reply({ error: 'invalid_grant' }, 400);
      if (grant === 'refresh_token') {
        const email = refreshes.get(body.refresh_token);
        refreshes.delete(body.refresh_token);
        return email && users.has(email) ? reply(issue(email, sidOf.get(body.refresh_token))) : reply({ error: 'invalid_grant' }, 400);
      }
    }
    const bearer = init.headers.authorization.replace('Bearer ', '');
    // 방문 집계는 로그인 없이 공개 키로 부른다. DB 함수와 같은 꼴만 받아 센다
    if (url.pathname === '/rest/v1/rpc/web_count_view') {
      if (world.legacy) return reply({ code: 'PGRST202', message: 'Could not find the function' }, 404);
      if (bearer !== ENV.SUPABASE_PUBLISHABLE_KEY) return reply({ message: 'anon only' }, 400);
      if (body.p_path !== null && /^\/([a-z0-9-]{1,24}\/)?$/.test(body.p_path ?? '') && /^[a-z0-9.:-]{1,80}$/.test(body.p_source ?? '')) {
        const row = world.visits.find((v) => v.path === body.p_path && v.source === body.p_source);
        if (row) row.hits += 1;
        else world.visits.push({ path: body.p_path, source: body.p_source, hits: 1 });
      }
      if (Array.isArray(body.p_facets) && body.p_facets.length <= 12) {
        for (const item of body.p_facets) {
          if (/^(visitor|gap|country|device|browser|os|lang|hour|bot|internal):[A-Za-z0-9._-]{1,32}$/.test(item ?? '')) world.facets.set(item, (world.facets.get(item) ?? 0) + 1);
        }
      }
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/rest/v1/rpc/web_count_visit') {
      if (bearer !== ENV.SUPABASE_PUBLISHABLE_KEY) return reply({ message: 'anon only' }, 400);
      if (/^\/([a-z0-9-]{1,24}\/)?$/.test(body.p_path ?? '') && /^[a-z0-9.:-]{1,80}$/.test(body.p_source ?? '')) {
        const row = world.visits.find((v) => v.path === body.p_path && v.source === body.p_source);
        if (row) row.hits += 1;
        else world.visits.push({ path: body.p_path, source: body.p_source, hits: 1 });
      }
      return new Response(null, { status: 204 });
    }
    if (bearer === ENV.SUPABASE_PUBLISHABLE_KEY && url.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = open[url.pathname.split('/').pop()];
      return fn ? reply(fn(body)) : reply({ message: 'permission denied' }, 403);
    }
    const email = tokens.get(bearer);
    const user = email && users.get(email);
    if (url.pathname === '/auth/v1/logout') {
      // scope=others 는 같은 계정의 다른 로그인이 가진 갱신 토큰을 무효로 만든다. 접근 토큰은 만료까지 살아 있다
      if (user && url.searchParams.get('scope') === 'others') {
        for (const [r, e] of refreshes) if (e === email && sidOf.get(r) !== sidOf.get(bearer)) refreshes.delete(r);
      }
      return new Response(null, { status: 204 });
    }
    if (!user) return reply({ message: 'JWT expired' }, 401);
    if (url.pathname === '/auth/v1/user/identities/authorize') {
      const provider = url.searchParams.get('provider');
      if (user.providers.includes(provider)) return reply({ error_code: 'identity_already_exists' }, 400);
      return reply({ url: `https://provider.example/${provider}?challenge=${url.searchParams.get('code_challenge')}` });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.split('/').pop();
      if (name === 'web_claim_session') {
        // 더 늦게 만든 로그인만 자리를 가져간다
        if (user.current === null || sidOf.get(bearer) > user.current) user.current = sidOf.get(bearer);
        return reply(user.current === sidOf.get(bearer));
      }
      if (user.current !== sidOf.get(bearer)) return reply({ code: '28000', message: 'session displaced' }, 403);
      const fn = functions[name];
      return fn ? reply(fn(user, body)) : reply({ message: 'no function' }, 404);
    }
    if (url.pathname === '/rest/v1/web_url_scans') return reply(user.current !== sidOf.get(bearer) ? [] : user.scans.map(({ id, host, path, at, summary }) => ({ id, host, path, at, summary })));
    if (url.pathname === '/rest/v1/web_shares') return reply(user.current !== sidOf.get(bearer) ? [] : user.shares.map(({ token_hash, report, ...row }) => row));
    if (url.pathname === '/rest/v1/web_watches') return reply(user.current !== sidOf.get(bearer) ? [] : user.watches);
    if (url.pathname === '/rest/v1/web_file_scans') return reply(user.current !== sidOf.get(bearer) ? [] : user.files.map(({ source, chunks, ...row }) => row));
    return reply({ message: 'not found' }, 404);
  };

  world.fetch = async (input, init = {}) => {
    const url = new URL(input);
    // 방문 집계는 화면을 열 때마다 나간다. 다른 시험이 세는 바깥 요청 기록에는 섞지 않는다
    if (!url.pathname.startsWith('/rest/v1/rpc/web_count_vi')) world.calls.push({ url: url.href, headers: init.headers ?? {} });
    if (url.origin === SUPABASE) return supabase(url, init);
    if (url.hostname === 'cloudflare-dns.com') {
      if (world.dnsDown) return new Response('', { status: 500 });
      const found = world.dns.get(url.searchParams.get('name'));
      const type = url.searchParams.get('type');
      const answers = (found ?? []).filter((a) => (type === 'A') !== a.includes(':')).map((data) => ({ type: type === 'A' ? 1 : 28, data }));
      return reply({ Status: found ? 0 : 3, Answer: answers });
    }
    const page = world.pages.get(url.href);
    return page ? page(init) : new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
  };
  world.sent = (host) => world.calls.filter((c) => new URL(c.url).hostname === host);
  return world;
};

export const html = (body, type = 'text/html; charset=utf-8') => () => new Response(body, { headers: { 'content-type': type } });
export const moved = (location) => () => new Response(null, { status: 302, headers: { location } });
