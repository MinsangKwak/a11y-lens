'use strict';
// 방문 집계. 화면 요청 한 번을 날짜 · 경로 · 유입 표시로만 센다.
// 화면의 스크립트 없이 서버에서 센다. 동의한 방문자에게만 도는 Google Analytics(frontend-vanilla-js/lib/analytics.js)와는 따로다.
// IP · 쿠키 · 브라우저 정보는 읽지 않고 보내지 않는다. 받는 값의 최종 확인은 DB 함수가 한다(backend-cloudflare-workers/supabase/web-admin.sql)

// 세는 화면. wrangler.jsonc 의 run_worker_first 와 같아야 Worker 가 이 요청을 받는다(project/tests/visits.test.mjs 가 대조한다)
// 처음 보이는 언어의 화면의 길. 다른 언어의 화면은 같은 길 앞에 /en 이나 /ko 가 붙는다
const ROOT = ['/', '/try/', '/contrast/', '/checklist/', '/reference/', '/first-click/', '/history/', '/guide/', '/about/', '/pricing/', '/account/', '/privacy/', '/terms/', '/developers/', '/board/', '/report/', '/shared/', '/demo/', '/changelog/'];
export const PAGES = [...ROOT, ...ROOT.map((path) => `/en${path}`), ...ROOT.map((path) => `/ko${path}`)];

const FROM = /^[a-z0-9-]{1,24}$/;
const HOST = /^[a-z0-9.-]{1,70}$/;
// 사람이 연 화면만 센다. 검색 로봇 · 링크 미리보기 · 감시 도구는 뺀다
const ROBOT = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|curl|wget|python|scrapy|facebookexternalhit|kakaotalk-scrap/i;

// 이 요청을 셀지, 센다면 어떤 유입으로 셀지 정한다. 세지 않으면 null 이다
export const visitOf = (request, url) => {
  if (request.method !== 'GET' || !PAGES.includes(url.pathname)) return null;
  const headers = request.headers;
  // 브라우저가 주소창 · 링크로 연 문서만. 미리 받아 두기(prefetch)는 본 것이 아니다
  const dest = headers.get('sec-fetch-dest');
  if (dest ? dest !== 'document' : !(headers.get('accept') ?? '').includes('text/html')) return null;
  if ((headers.get('sec-purpose') ?? headers.get('purpose') ?? '').includes('prefetch')) return null;
  const agent = headers.get('user-agent') ?? '';
  if (!agent || ROBOT.test(agent)) return null;

  const from = url.searchParams.get('from') ?? '';
  if (FROM.test(from)) return { path: url.pathname, source: from };
  // 머리글이 없거나 읽을 수 없으면 직접 연 방문으로 센다
  let referrer = null;
  try { referrer = new URL(headers.get('referer') ?? ''); } catch {}
  if (!referrer) return { path: url.pathname, source: 'direct' };
  if (referrer.host === url.host) return { path: url.pathname, source: 'internal' };
  const host = referrer.hostname.toLowerCase();
  return { path: url.pathname, source: HOST.test(host) ? `ref:${host}` : 'ref:other' };
};
