'use strict';
// 시험용 가짜 바깥 세상 — Supabase, DNS, 검사 대상 사이트. Worker 가 내보내는 요청을 전부 여기서 받는다.
// 한도 · 격리의 진짜 판단은 db/web.sql 에 있고 db/test/web.test.sql 이 본다. 여기는 그 함수들의 응답 모양만 흉내 낸다

import { FREE } from '../../worker/lib/plans.js';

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
    scans: () => [...users.values()].flatMap((u) => u.scans),
    user: (email) => users.get(email),
  };

  const issue = (email) => {
    serial += 1;
    if (!users.has(email)) users.set(email, { email, consents: new Set(), used: 0, bonus: 0, scans: [], gone: false, providers: ['github'] });
    const access = `h.${b64({ email, sub: email, n: serial, app_metadata: { providers: users.get(email).providers } })}.s`;
    const refresh = `rt-${serial}`;
    tokens.set(access, email);
    refreshes.set(refresh, email);
    return { access_token: access, refresh_token: refresh, expires_in: 3600 };
  };
  world.signIn = (email = 'tester@example.com') => issue(email);
  world.expire = (access) => tokens.delete(access);

  const status = (u, consent) => ({ plan: 'free', daily: FREE.dailyScans, used: u.used, bonus: u.bonus, stored: u.scans.length, storedLimit: FREE.storedScans, retentionDays: FREE.retentionDays, consent: u.consents.has(consent) });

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
    web_delete_account: (u) => {
      users.delete(u.email);
      for (const [t, e] of tokens) if (e === u.email) tokens.delete(t);
      return true;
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
        return email && users.has(email) ? reply(issue(email)) : reply({ error: 'invalid_grant' }, 400);
      }
    }
    const email = tokens.get(init.headers.authorization.replace('Bearer ', ''));
    const user = email && users.get(email);
    if (url.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
    if (!user) return reply({ message: 'JWT expired' }, 401);
    if (url.pathname === '/auth/v1/user/identities/authorize') {
      const provider = url.searchParams.get('provider');
      if (user.providers.includes(provider)) return reply({ error_code: 'identity_already_exists' }, 400);
      return reply({ url: `https://provider.example/${provider}?challenge=${url.searchParams.get('code_challenge')}` });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = functions[url.pathname.split('/').pop()];
      return fn ? reply(fn(user, body)) : reply({ message: 'no function' }, 404);
    }
    if (url.pathname === '/rest/v1/web_url_scans') return reply(user.scans.map(({ id, host, path, at, summary }) => ({ id, host, path, at, summary })));
    return reply({ message: 'not found' }, 404);
  };

  world.fetch = async (input, init = {}) => {
    const url = new URL(input);
    world.calls.push({ url: url.href, headers: init.headers ?? {} });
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
