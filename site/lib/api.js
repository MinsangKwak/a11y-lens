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
// ── 파일 · ZIP 검사의 저장 ───────────────────────────────────────────────────
// 큰 배열을 한 번에 펼치면 인자 수 한도에 걸린다. 작은 덩어리로 나눠 글자로 바꾼다
const toBase64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const fileState = async () => {
  const res = await fetch('/api/files');
  return { status: res.status, body: res.ok ? await jsonOf(res) : null };
};

/**
 * 검사 한 건을 계정에 남긴다. 요약이 먼저 남고, 서버가 원본을 둘 수 있다고 답하면 조각으로 올린다.
 * 돌려주는 값: { ok, store, why, uploaded, reason } — store 는 서버가 원본을 받기로 했는지, uploaded 는 끝까지 올렸는지
 */
export const saveFile = async (item, chunkBytes, onProgress = () => {}) => {
  let begun;
  try {
    const res = await post('/api/files/begin', { kind: item.kind, name: item.name, bytes: item.bytes.length, pages: item.pages, summary: item.summary });
    if (!res.ok) return { ok: false, reason: res.status === 401 ? 'login' : 'server' };
    begun = (await jsonOf(res))?.result;
  } catch {
    return { ok: false, reason: 'server' };
  }
  if (!begun?.ok) return { ok: false, reason: begun?.reason ?? 'server' };
  if (!begun.store) return { ok: true, store: false, why: begun.why, status: begun.status };
  try {
    const total = Math.ceil(item.bytes.length / chunkBytes);
    for (let seq = 0; seq < total; seq += 1) {
      onProgress(seq + 1, total);
      const res = await fetch(`/api/files/chunk?id=${begun.id}&seq=${seq}`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: toBase64(item.bytes.subarray(seq * chunkBytes, (seq + 1) * chunkBytes)) });
      if (!res.ok || (await jsonOf(res))?.result !== true) return { ok: true, store: true, uploaded: false };
    }
    const sealed = await post('/api/files/seal', { id: begun.id });
    return { ok: true, store: true, uploaded: sealed.ok && (await jsonOf(sealed))?.result === true, status: begun.status };
  } catch {
    return { ok: true, store: true, uploaded: false };
  }
};

/** 저장한 원본을 조각으로 받아 잇는다. 받지 못하면 null */
export const fetchSource = async (id, bytes, chunkBytes) => {
  const parts = [];
  for (let seq = 0; seq * chunkBytes < bytes; seq += 1) {
    const res = await fetch(`/api/files/chunk?id=${id}&seq=${seq}`);
    const data = res.ok ? (await jsonOf(res))?.data : null;
    if (typeof data !== 'string') return null;
    parts.push(fromBase64(data));
  }
  return new Blob(parts, { type: 'application/octet-stream' });
};

export const deleteFiles = async (id) => (await post('/api/files/delete', id ? { id } : {})).ok;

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
