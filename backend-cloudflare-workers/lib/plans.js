'use strict';
// 무료 한도와 동의문 판. 화면에 보여 주는 숫자의 원본이다.
// 실제로 막는 것은 backend-cloudflare-workers/supabase/web.sql 의 web_plans 와 함수다 — 여기 숫자를 바꾸면 그쪽 seed 도 함께 바꾼다.
// 둘이 어긋나면 화면이 약속한 한도와 서버가 막는 한도가 달라지므로 project/tests/worker.test.mjs 가 대조한다

export const FREE = {
  plan: 'free',
  // 하루는 한국 시간 자정에 바뀐다. 판단은 DB 가 한다
  dailyScans: 5,
  storedScans: 30,
  retentionDays: 30,
};

// 동의문의 내용(무엇을 보내고 무엇을 얼마나 두는지)이 바뀌면 이 값을 올린다. 올리면 모든 계정이 다시 동의한다
export const CONSENT_VERSION = '2026-11-30-score';

// 주소 검사 한 번이 가져올 수 있는 양. 무료 Worker 의 하위 요청 50건 · CPU 10ms 안에 들게 잡았다
export const LIMITS = {
  concurrentScans: 8,
  concurrentRenders: 2,
  pageBytes: 2 * 1024 * 1024,
  styleBytes: 512 * 1024,
  stylesPerScan: 12,
  redirects: 3,
  timeoutMs: 10000,
  urlLength: 2048,
};

export const PROVIDER_LABEL = { github: 'GitHub', google: 'Google', kakao: '카카오' };

// 파일 · ZIP 검사의 원본 저장 한도. backend-cloudflare-workers/supabase/web-files.sql 의 web_plans 기본값과 같아야 한다.
// 원본을 DB 에 두므로(무료 500MB) 작게 잡았다. 넘는 파일은 요약만 남는다
export const FILES = { fileBytes: 5_000_000, storageBytes: 20_000_000 };

// 원본을 나눠 보내는 조각의 크기(바이트). base64 로 3분의 4가 되어도 DB 함수의 조각 한도(40만 자) 안이다
export const CHUNK_BYTES = 240_000;

// 원본 저장의 동의문 판. 주소 검사의 동의와 따로 받는다 — 서버에 남는 것이 다르다
export const FILE_CONSENT_VERSION = 'files-2026-11-23';

// 공유 링크. 살아 있는 링크 수와 고를 수 있는 기간은 backend-cloudflare-workers/supabase/web-extras.sql 의 web_share_create 와 같아야 한다
export const SHARE = { active: 5, days: [1, 7, 30] };

// 공유 링크의 동의문 판. 걸린 자리의 선택자가 서버에 남고 로그인 없이 읽히므로 따로 받는다
export const SHARE_CONSENT_VERSION = 'share-2026-11-30';

// API 키. 키 수와 하루 호출 수는 backend-cloudflare-workers/supabase/web-extras.sql 의 web_key_create · web_key_call 과 같아야 한다
export const API = { keys: 2, dailyCalls: 100 };

// 재검사 목록. 주소 수는 backend-cloudflare-workers/supabase/web-extras.sql 의 web_watch_add 와 같아야 한다. 서버가 대신 검사하지 않으므로 크론을 쓰지 않는다
export const WATCHES = { max: 3, everyDays: 7 };

// 사이트맵으로 한 번에 검사하는 페이지 수와 목록에 보여 주는 주소 수. 페이지마다 하루 한도에서 한 번씩 쓴다
export const SITEMAP = { pages: 5, listed: 50, bytes: 512 * 1024 };
