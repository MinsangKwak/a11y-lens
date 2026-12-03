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

// 요청 하나가 쓰는 Supabase 창구. 주소와 공개 키, 바깥으로 나가는 fetch 를 한 번만 받아 둔다
export const supabase = (env, fetch) => {
  const base = env.SUPABASE_URL.replace(/\/$/, '');
  const call = (path, { method = 'POST', token, body } = {}) => fetch(base + path, {
    method,
    headers: {
      apikey: env.SUPABASE_PUBLISHABLE_KEY,
      authorization: `Bearer ${token ?? env.SUPABASE_PUBLISHABLE_KEY}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const oauth = (provider, redirectTo, challenge) => new URLSearchParams({ provider, redirect_to: redirectTo, code_challenge: challenge, code_challenge_method: 's256' });
  return {
    authorizeUrl: (provider, redirectTo, challenge) => `${base}/auth/v1/authorize?${oauth(provider, redirectTo, challenge)}`,
    // 로그인한 계정에 다른 제공자를 잇는다. 주소를 직접 만들지 않고 Supabase 에 물어 받는다 —
    // 누구의 계정에 이을지를 토큰으로 확인한 뒤에만 제공자로 보낼 주소를 내주기 때문이다
    linkUrl: (token, provider, redirectTo, challenge) => call(`/auth/v1/user/identities/authorize?${oauth(provider, redirectTo, challenge)}&skip_http_redirect=true`, { method: 'GET', token }),
    exchangeCode: (code, verifier) => call('/auth/v1/token?grant_type=pkce', { body: { auth_code: code, code_verifier: verifier } }),
    refreshSession: (refresh) => call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: refresh } }),
    signOut: (token) => call('/auth/v1/logout?scope=local', { token }),
    // 이 로그인만 남기고 같은 계정의 다른 로그인을 끊는다. 갱신 토큰이 무효가 된다
    signOutOthers: (token) => call('/auth/v1/logout?scope=others', { token }),
    // token 을 주지 않으면 공개 키로 부른다. 로그인 없이 여는 길(공유 링크 읽기 · 방문 집계)이 그렇게 쓴다
    rpc: (token, name, args = {}) => call(`/rest/v1/rpc/${name}`, { token, body: args }),
    select: (token, query) => call(`/rest/v1/${query}`, { method: 'GET', token }),
  };
};

// 화면에 보여 줄 신원. 토큰은 Supabase 가 방금 받아 준 것만 넘긴다 — 여기서 서명을 다시 보지 않는다
export const identityOf = (token) => {
  const p = payloadOf(token);
  if (!p) return null;
  const linked = Array.isArray(p.app_metadata?.providers) ? p.app_metadata.providers.filter((x) => typeof x === 'string') : [];
  return { email: typeof p.email === 'string' ? p.email : '', providers: linked };
};
