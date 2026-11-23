'use strict';
// 로그인 상태는 HttpOnly 쿠키에만 둔다. 페이지의 스크립트는 토큰을 읽지 못하고 신원만 받는다 —
// 데스크톱이 렌더러에 토큰을 주지 않는 것과 같은 선택이다(지침 5장)

import { refreshSession } from './supabase.js';

// __Host- 접두사는 Secure · Path=/ · Domain 없음을 브라우저가 강제한다. 하위 도메인이 덮어쓰지 못한다
export const COOKIE = { access: '__Host-al-at', refresh: '__Host-al-rt', pkce: '__Host-al-pk' };

const REFRESH_DAYS = 30;

export const parseCookies = (header) => {
  const out = {};
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
};

// Lax 는 다른 사이트에서 넘어온 POST 에 쿠키를 싣지 않는다. 로그인 뒤 돌아오는 GET 에는 실린다
export const cookie = (name, value, maxAge) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const pkcePair = async () => {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge };
};

const TOKEN = /^[\w.~+/=-]{1,4096}$/;

export const sessionCookies = (tokens) => {
  if (!TOKEN.test(tokens?.access_token ?? '') || !TOKEN.test(tokens?.refresh_token ?? '')) return null;
  const life = Math.max(60, Math.min(Number(tokens.expires_in) || 3600, 86400));
  return [cookie(COOKIE.access, tokens.access_token, life), cookie(COOKIE.refresh, tokens.refresh_token, REFRESH_DAYS * 86400)];
};

export const clearCookies = () => [cookie(COOKIE.access, '', 0), cookie(COOKIE.refresh, '', 0)];

// 요청 하나의 로그인 상태. 접근 토큰이 만료됐으면 한 번 갱신해 다시 부르고, 바뀐 쿠키를 응답에 실을 수 있게 모아 둔다
export const openSession = (request, env, deps) => {
  const jar = parseCookies(request.headers.get('cookie'));
  const s = {
    access: TOKEN.test(jar[COOKIE.access] ?? '') ? jar[COOKIE.access] : null,
    refresh: TOKEN.test(jar[COOKIE.refresh] ?? '') ? jar[COOKIE.refresh] : null,
    set: [],
  };
  const renew = async () => {
    if (!s.refresh) return false;
    let res;
    try {
      res = await refreshSession(env, deps, s.refresh);
    } catch {
      return false;
    }
    if (!res.ok) {
      // 거절된 갱신 토큰은 다시 써도 거절된다. 지워서 로그인 화면으로 돌려보낸다. 서버 장애(5xx)면 그대로 둔다
      if (res.status < 500) {
        s.access = null;
        s.refresh = null;
        s.set = clearCookies();
      }
      return false;
    }
    const tokens = await res.json().catch(() => null);
    const cookies = sessionCookies(tokens);
    if (!cookies) return false;
    s.access = tokens.access_token;
    s.refresh = tokens.refresh_token;
    s.set = cookies;
    return true;
  };
  // fn(token) 은 Supabase 응답을 돌려준다. 로그인이 없거나 끝내 거절되면 null
  s.call = async (fn) => {
    if (!s.access && !(await renew())) return null;
    let res = await fn(s.access);
    if (res.status === 401 && (await renew())) res = await fn(s.access);
    return res.status === 401 ? null : res;
  };
  return s;
};
