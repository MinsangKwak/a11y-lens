'use strict';
// 서버(/api/)를 부르는 자리. 로그인 토큰은 스크립트가 읽을 수 없는 쿠키에 있어 여기서 다루지 않는다
import { read, write, KEYS } from '/lib/store.js';
import { toCache, todayKst } from '/lib/remote.js';

// 이 페이지가 서버를 부를 수 있는지. 부를 수 없는 페이지의 CSP 는 connect-src 'none' 이다
export const canCall = () => Boolean(document.querySelector('meta[name="a11y-lens-api"]'));

const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const jsonOf = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};

// 사용량이 바뀔 때마다 남겨 둔 값을 고치고 메뉴의 표시를 다시 그리게 알린다
export const remember = (cache) => {
  write(KEYS.account, cache);
  document.dispatchEvent(new CustomEvent('a11y-lens:usage'));
};

export const rememberStatus = (status) => remember({ ...read(KEYS.account, {}), signedIn: true, day: todayKst(), plan: status.plan, used: status.used, daily: status.daily, bonus: status.bonus, stored: status.stored, storedLimit: status.storedLimit });

export const fetchMe = async () => {
  const res = await fetch('/api/me');
  const me = res.ok ? await jsonOf(res) : null;
  if (me) remember(toCache(me, todayKst()));
  return me;
};

export const agree = async (version) => (await post('/api/consent', { version })).ok;
export const logout = async () => {
  const ok = (await post('/api/auth/logout', {})).ok;
  if (ok) remember({ signedIn: false, day: todayKst() });
  return ok;
};
export const history = async () => {
  const res = await fetch('/api/history');
  return { status: res.status, scans: res.ok ? (await jsonOf(res))?.scans ?? [] : [] };
};
export const deleteScans = async (id) => (await post('/api/history/delete', id ? { id } : {})).ok;
export const deleteAccount = async () => {
  const ok = (await post('/api/account/delete', { confirm: 'delete' })).ok;
  if (ok) remember({ signedIn: false, day: todayKst() });
  return ok;
};
export const finishScan = (scan, summary) => post('/api/scan-finish', { scan, summary }).catch(() => null);

// 문서나 스타일시트를 바이트로 받는다. 실패하면 { ok: false, status, body }
const bytesFrom = async (path, payload) => {
  let res;
  try {
    res = await post(path, payload);
  } catch {
    return { ok: false, status: 0, body: null };
  }
  if (!res.ok) return { ok: false, status: res.status, body: await jsonOf(res) };
  try {
    return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers };
  } catch {
    // 정해 둔 크기를 넘으면 서버가 흐름을 끊는다
    return { ok: false, status: 422, body: { error: 'fetch', reason: 'size' } };
  }
};

export const fetchPage = (url) => bytesFrom('/api/scan-url', { url });
export const fetchStyle = (scan, url) => bytesFrom('/api/scan-asset', { scan, url });
