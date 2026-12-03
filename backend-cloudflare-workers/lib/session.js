'use strict';
// 인증 토큰은 HttpOnly 쿠키에 보관하고 페이지에는 로그인한 사용자의 정보만 전달한다.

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
export const openSession = (request, db) => {
  const jar = parseCookies(request.headers.get('cookie'));
  const session = {
    access: TOKEN.test(jar[COOKIE.access] ?? '') ? jar[COOKIE.access] : null,
    refresh: TOKEN.test(jar[COOKIE.refresh] ?? '') ? jar[COOKIE.refresh] : null,
    // 응답에 실을 Set-Cookie. 토큰을 갱신하거나 로그인이 끊기면 채워진다
    cookies: [],
  };
  const renew = async () => {
    if (!session.refresh) return false;
    let res;
    try {
      res = await db.refreshSession(session.refresh);
    } catch {
      return false;
    }
    if (!res.ok) {
      // 거절된 갱신 토큰은 다시 써도 거절된다. 지워서 로그인 화면으로 돌려보낸다. 서버 장애(5xx)면 그대로 둔다
      if (res.status < 500) {
        session.access = null;
        session.refresh = null;
        session.cookies = clearCookies();
      }
      return false;
    }
    const tokens = await res.json().catch(() => null);
    const cookies = sessionCookies(tokens);
    if (!cookies) return false;
    session.access = tokens.access_token;
    session.refresh = tokens.refresh_token;
    session.cookies = cookies;
    return true;
  };
  // fn(token) 은 Supabase 응답을 돌려준다. 로그인이 없거나 끝내 거절되면 null
  session.call = async (fn) => {
    if (!session.access && !(await renew())) return null;
    let res = await fn(session.access);
    if (res.status === 401 && (await renew())) res = await fn(session.access);
    return res.status === 401 ? null : res;
  };
  session.select = (query) => session.call((token) => db.select(token, query));
  // DB 함수를 부르고 돌려준 JSON 을 읽는다. 로그인이 없으면 login 이 false, 함수가 실패하면 data 가 null 이다
  session.rpc = async (name, args) => {
    const res = await session.call((token) => db.rpc(token, name, args));
    if (res === null) return { login: false };
    if (!res.ok) {
      // 같은 계정으로 다른 곳에서 새로 로그인해 이 로그인이 밀려났다(backend-cloudflare-workers/supabase/web.sql 의 web_session_ok).
      // 판단은 DB 가 했고 여기서는 쿠키를 지워 화면이 로그인을 다시 묻게만 한다
      if (res.status === 403 && (await res.json().catch(() => null))?.message === 'session displaced') {
        session.cookies = clearCookies();
        return { login: false, displaced: true };
      }
      return { login: true, data: null };
    }
    return { login: true, data: await res.json().catch(() => null) };
  };
  return session;
};
