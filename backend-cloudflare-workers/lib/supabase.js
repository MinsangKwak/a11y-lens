'use strict';
// Supabase 를 REST 로 부른다. 클라이언트 라이브러리를 들이지 않는다 — 쓰는 길이 로그인 교환과 함수 호출뿐이다.
// 모든 DB 호출은 로그인한 사람의 토큰으로 한다. 서버 비밀(service_role)을 쓰지 않으므로 격리는 RLS 가 그대로 맡는다(작업 지침)

const payloadOf = (jwt) => {
  try {
    const part = String(jwt).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
};

// 주소와 공개 키가 둘 다 있어야 로그인이 켜진다.
// RLS 를 무시하는 키가 실수로 들어오면 켜지 않는다 — 그 키로 도는 것보다 꺼져 있는 편이 낫다
export const configured = (env) => {
  const key = env.SUPABASE_PUBLISHABLE_KEY ?? '';
  if (!key || key.startsWith('sb_secret_') || payloadOf(key)?.role === 'service_role') return false;
  try {
    const url = new URL(env.SUPABASE_URL ?? '');
    return url.protocol === 'https:' && url.pathname === '/' && !url.search;
  } catch {
    return false;
  }
};

const base = (env) => env.SUPABASE_URL.replace(/\/$/, '');

const call = (env, deps, path, { method = 'POST', token, body } = {}) => deps.fetch(base(env) + path, {
  method,
  headers: {
    apikey: env.SUPABASE_PUBLISHABLE_KEY,
    authorization: `Bearer ${token ?? env.SUPABASE_PUBLISHABLE_KEY}`,
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
  },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const authorizeUrl = (env, provider, redirectTo, challenge) => {
  const url = new URL(base(env) + '/auth/v1/authorize');
  url.searchParams.set('provider', provider);
  url.searchParams.set('redirect_to', redirectTo);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 's256');
  return url.href;
};

// 로그인한 계정에 다른 제공자를 잇는다. 주소를 직접 만들지 않고 Supabase 에 물어 받는다 —
// 누구의 계정에 이을지를 토큰으로 확인한 뒤에만 제공자로 보낼 주소를 내주기 때문이다
export const linkUrl = (env, deps, token, provider, redirectTo, challenge) => {
  const query = new URLSearchParams({ provider, redirect_to: redirectTo, code_challenge: challenge, code_challenge_method: 's256', skip_http_redirect: 'true' });
  return call(env, deps, `/auth/v1/user/identities/authorize?${query}`, { method: 'GET', token });
};

export const exchangeCode = (env, deps, code, verifier) => call(env, deps, '/auth/v1/token?grant_type=pkce', { body: { auth_code: code, code_verifier: verifier } });
export const refreshSession = (env, deps, refresh) => call(env, deps, '/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: refresh } });
export const signOut = (env, deps, token) => call(env, deps, '/auth/v1/logout?scope=local', { token });
// 이 로그인만 남기고 같은 계정의 다른 로그인을 끊는다. 갱신 토큰이 무효가 된다
export const signOutOthers = (env, deps, token) => call(env, deps, '/auth/v1/logout?scope=others', { token });
export const rpc = (env, deps, token, name, args = {}) => call(env, deps, `/rest/v1/rpc/${name}`, { token, body: args });
export const select = (env, deps, token, query) => call(env, deps, `/rest/v1/${query}`, { method: 'GET', token });

// 화면에 보여 줄 신원. 토큰은 Supabase 가 방금 받아 준 것만 넘긴다 — 여기서 서명을 다시 보지 않는다
export const identityOf = (token) => {
  const p = payloadOf(token);
  if (!p) return null;
  const linked = Array.isArray(p.app_metadata?.providers) ? p.app_metadata.providers.filter((x) => typeof x === 'string') : [];
  return { email: typeof p.email === 'string' ? p.email : '', providers: linked };
};
