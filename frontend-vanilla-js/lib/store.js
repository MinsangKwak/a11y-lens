'use strict';
// 이 브라우저에만 남기는 기록. 페이지는 localStorage 를 직접 만지지 않고 여기만 부른다.
// 로그인을 붙일 때 이 모듈의 read · write · clear 를 계정 저장소로 갈아 끼우면 페이지는 그대로 둔다.
// 저장 공간이 막힌 환경(사생활 보호 창, 차단 설정)에서도 페이지가 돌도록 실패는 삼키고 기본값을 돌려준다

const PREFIX = 'a11y-lens:';
export const storageKey = (key) => PREFIX + key;

// 지울 때 빠뜨리지 않게 남기는 기록의 이름을 한곳에 모은다
export const KEYS = {
  firstClick: 'first-click.v1',
  checklist: 'checklist.v1',
  // 마지막으로 확인한 주소 검사 사용량. 숫자만 두고 누구인지는 남기지 않는다
  account: 'account.v1',
  recent: 'recent.v1',
  motion: 'motion.v1',
  // 고른 화면 색(light · dark). 시스템 설정을 따를 때는 두지 않는다(theme.js 가 같은 이름으로 읽는다)
  theme: 'theme.v1',
  // 주소별 지난 검사의 지문과 점수. 선택자와 글귀는 두지 않는다(baseline.js)
  baselines: 'baselines.v1',
  // 개선 보드. 보낸 항목의 규칙 · 선택자와 직접 적은 담당자 · 상태가 남는다(board.js)
  board: 'board.v1',
  // 방문 분석 동의 여부와 고른 날짜(analytics.js)
  analytics: 'analytics.v1',
};

export const SESSION_KEYS = { work: 'work.v1', urlStart: 'url-start.v1', urlSalt: 'url-salt.v1', compared: 'compared.v1' };

export const read = (key, fallback) => {
  try {
    const raw = localStorage.getItem(storageKey(key));
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
};

export const write = (key, value) => {
  try {
    localStorage.setItem(storageKey(key), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

// 한 기록만 지운다. 고른 설정을 시스템 값으로 되돌릴 때 쓴다
export const remove = (key) => {
  try {
    localStorage.removeItem(storageKey(key));
    return true;
  } catch {
    return false;
  }
};

export const readSession = (key, fallback) => {
  try {
    const raw = sessionStorage.getItem(storageKey(key));
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
};

export const writeSession = (key, value) => {
  try {
    sessionStorage.setItem(storageKey(key), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

export const takeSession = (key) => {
  const value = readSession(key, null);
  try { sessionStorage.removeItem(storageKey(key)); } catch { return null; }
  return value;
};

export const clearWork = () => {
  let ok = true;
  try {
    localStorage.removeItem(storageKey(KEYS.recent));
    localStorage.removeItem(storageKey(KEYS.baselines));
  } catch { ok = false; }
  try {
    sessionStorage.removeItem(storageKey(SESSION_KEYS.work));
    sessionStorage.removeItem(storageKey(SESSION_KEYS.urlSalt));
    sessionStorage.removeItem(storageKey(SESSION_KEYS.compared));
  } catch { ok = false; }
  return ok;
};

// 이 사이트가 남긴 기록만 지운다. 같은 출처의 다른 저장값은 건드리지 않는다
export const clear = () => {
  try {
    for (const key of Object.values(KEYS)) localStorage.removeItem(storageKey(key));
    for (const key of Object.values(SESSION_KEYS)) sessionStorage.removeItem(storageKey(key));
    // 고른 언어는 서버가 읽어야 해서 쿠키에 있다(backend-cloudflare-workers/index.js 의 LANG_COOKIE)
    if (typeof document !== 'undefined') document.cookie = 'a11y-lens-lang=; Path=/; Secure; SameSite=Lax; Max-Age=0';
    return true;
  } catch {
    return false;
  }
};

export const count = () => {
  try {
    return Object.values(KEYS).filter((key) => localStorage.getItem(storageKey(key)) !== null).length
      + Object.values(SESSION_KEYS).filter((key) => sessionStorage.getItem(storageKey(key)) !== null).length;
  } catch {
    return 0;
  }
};

