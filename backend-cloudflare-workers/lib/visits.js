'use strict';
// 방문 집계. 화면 요청 한 번을 날짜 · 경로 · 유입 표시로 세고, 방문자 수와 접속 환경은 날짜별 합계로만 센다.
// 화면의 스크립트 없이 서버에서 센다. 동의한 방문자에게만 도는 Google Analytics(frontend-vanilla-js/lib/analytics.js)와는 따로다.
// 방문자를 가르는 값은 브라우저 쿠키에 적어 둔 "마지막으로 온 날짜" 하나다. 번호를 붙이지 않으므로 두 방문이 같은 사람인지는 서버도 모른다.
// IP 는 읽지 않는다. 나라 · 기기 · 브라우저는 이름만 골라 그날의 합계에 더하고 요청별로 남기지 않는다.
// 받는 값의 최종 확인은 DB 함수가 한다(backend-cloudflare-workers/supabase/web-visitors.sql)

// 세는 화면. wrangler.jsonc 의 run_worker_first 와 같아야 Worker 가 이 요청을 받는다(project/tests/visits.test.mjs 가 대조한다)
export const PAGES = ['/', '/try/', '/contrast/', '/checklist/', '/accessibility/', '/reference/', '/first-click/', '/history/', '/guide/', '/about/', '/pricing/', '/account/', '/privacy/', '/terms/', '/developers/', '/board/', '/report/', '/shared/', '/demo/', '/changelog/'];

// 마지막으로 온 날짜를 적는 쿠키. 값은 한국 날짜(2026-12-16)이거나 운영자 표시(op)다. 스크립트는 읽지 못한다
export const SEEN_COOKIE = 'a11y-lens-seen';
export const OPERATOR = 'op';
const SEEN_DAYS = 400;
export const seenCookie = (value) => `${SEEN_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SEEN_DAYS * 86400}`;

const FROM = /^[a-z0-9-]{1,24}$/;
const HOST = /^[a-z0-9.-]{1,70}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// 이름을 아는 로봇. 앞에서부터 맞춰 보므로 더 긴 이름을 먼저 둔다. 이름은 운영 현황에 그대로 나온다
const ROBOTS = [
  // AI 답변 도구가 보내는 수집 · 검색 · 사용자 요청
  'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User',
  'Google-CloudVertexBot', 'GoogleOther', 'Applebot-Extended', 'meta-externalagent', 'Amazonbot', 'Bytespider', 'CCBot', 'DuckAssistBot', 'MistralAI-User', 'cohere-ai', 'YouBot', 'Diffbot',
  // 검색 엔진
  'Googlebot', 'bingbot', 'Yeti', 'Daum', 'Baiduspider', 'YandexBot', 'DuckDuckBot', 'Applebot',
  // 링크 미리보기
  'kakaotalk-scrap', 'facebookexternalhit', 'Slackbot', 'Twitterbot', 'Discordbot',
];
const ROBOT_NAMES = ROBOTS.map((name) => [name, name.toLowerCase()]);
// 이름을 모르는 로봇 · 감시 도구 · 스크립트
const ROBOT = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|curl|wget|python|scrapy|inspect/i;

// 로봇이면 이름을, 이름을 모르는 로봇이면 other 를, 사람이 쓰는 브라우저면 null 을 준다
export const robotOf = (agent) => {
  const lower = agent.toLowerCase();
  const known = ROBOT_NAMES.find(([, needle]) => lower.includes(needle));
  if (known) return known[0];
  return !agent || ROBOT.test(agent) ? 'other' : null;
};

// 브라우저 정보에서 기기 갈래 · 브라우저 · 운영체제의 이름만 고른다. 판 번호와 기종은 버린다
export const agentOf = (agent) => {
  const os = /Windows/.test(agent) ? 'Windows' : /iPhone|iPad|iPod/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android' : /Mac OS X|Macintosh/.test(agent) ? 'macOS' : /CrOS/.test(agent) ? 'ChromeOS' : /Linux/.test(agent) ? 'Linux' : 'other';
  const device = /iPad|Tablet/.test(agent) || (/Android/.test(agent) && !/Mobile/.test(agent)) ? 'tablet' : /Mobi|iPhone|iPod|Android/.test(agent) ? 'mobile' : 'desktop';
  const browser = /Edg(e|A|iOS)?\//.test(agent) ? 'Edge' : /Whale\//.test(agent) ? 'Whale' : /SamsungBrowser\//.test(agent) ? 'Samsung' : /OPR\/|Opera/.test(agent) ? 'Opera' : /KAKAOTALK/i.test(agent) ? 'KakaoTalk' : /NAVER\(/.test(agent) ? 'NaverApp' : /Firefox\/|FxiOS\//.test(agent) ? 'Firefox' : /Chrome\/|CriOS\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'other';
  return { os, device, browser };
};

// 한국 날짜. 방문 집계의 하루는 DB(web_today)와 같이 한국 시간으로 끊는다
export const kstDay = (now) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400e3);
// 그 주의 월요일
const weekStart = (day) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
};
const gapOf = (days) => (days <= 1 ? '1' : days <= 7 ? '2-7' : days <= 30 ? '8-30' : '31plus');

const cookieOf = (header, name) => {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return '';
};

// 이 방문이 오늘 · 이번 주 · 이번 달의 첫 방문인지를 쿠키의 날짜 하나로 가른다.
// 쿠키가 없고 사이트 안에서 넘어온 요청은 쿠키를 받지 않는 브라우저로 보고 방문자로 세지 않는다 — 화면마다 새 방문자로 세는 일을 막는다
const visitorOf = (seen, today, source, tracked) => {
  if (!tracked) return { facets: source === 'internal' ? [] : ['visitor:untracked'], counted: source !== 'internal', cookie: null };
  if (!DAY.test(seen) || seen > today) {
    if (source === 'internal') return { facets: [], counted: false, cookie: seenCookie(today) };
    return { facets: ['visitor:day', 'visitor:week', 'visitor:month', 'visitor:new'], counted: true, cookie: seenCookie(today) };
  }
  if (seen === today) return { facets: [], counted: false, cookie: null };
  const facets = ['visitor:day', 'visitor:back', `gap:${gapOf(daysBetween(seen, today))}`];
  if (seen < weekStart(today)) facets.push('visitor:week');
  if (seen.slice(0, 7) < today.slice(0, 7)) facets.push('visitor:month');
  return { facets, counted: true, cookie: seenCookie(today) };
};

// 방문자 집계를 켰는가. 시작 날짜가 날짜 꼴이고 오늘이 그날이거나 그 뒤여야 한다
export const countingOn = (since, today) => DAY.test(since ?? '') && today >= since;

const COUNTRY = /^[A-Z]{2}$/;
const LANG = /^[a-z]{2,3}$/;

// 이 요청을 셀지, 센다면 무엇으로 셀지 정한다. 세지 않으면 null 이다.
// path 가 null 이면 화면 조회로는 세지 않고 facets(로봇 이름 · 운영자 조회)만 더한다
// since 는 방문자 · 접속 환경 · 로봇 집계를 시작하는 한국 날짜(wrangler.jsonc 의 VISITOR_COUNT_FROM)다.
// 비어 있거나 그날이 오기 전이면 예전처럼 경로와 유입 표시만 세고(facets 가 null), 쿠키를 두지 않는다 —
// 처리방침에 적은 날짜보다 먼저 세지 않으려는 것이다
export const visitOf = (request, url, now = Date.now(), since = '') => {
  if (request.method !== 'GET' || !PAGES.includes(url.pathname)) return null;
  const headers = request.headers;
  const agent = headers.get('user-agent') ?? '';
  const robot = robotOf(agent);
  const today = kstDay(now);
  const counting = countingOn(since, today);
  if (robot) return counting ? { path: null, source: null, facets: [`bot:${robot}`], cookie: null } : null;
  // 브라우저가 주소창 · 링크로 연 문서만. 미리 받아 두기(prefetch)는 본 것이 아니다
  const dest = headers.get('sec-fetch-dest');
  if (dest ? dest !== 'document' : !(headers.get('accept') ?? '').includes('text/html')) return null;
  if ((headers.get('sec-purpose') ?? headers.get('purpose') ?? '').includes('prefetch')) return null;

  const seen = cookieOf(headers.get('cookie'), SEEN_COOKIE);
  // 운영 현황을 연 브라우저의 조회는 방문에 섞지 않고 따로 센다
  if (counting && seen === OPERATOR) return { path: null, source: null, facets: ['internal:view'], cookie: null };

  const from = url.searchParams.get('from') ?? '';
  let source = 'direct';
  if (FROM.test(from)) source = from;
  else {
    // 머리글이 없거나 읽을 수 없으면 직접 연 방문으로 센다
    let referrer = null;
    try { referrer = new URL(headers.get('referer') ?? ''); } catch {}
    if (referrer?.host === url.host) source = 'internal';
    else if (referrer) {
      const host = referrer.hostname.toLowerCase();
      source = HOST.test(host) ? `ref:${host}` : 'ref:other';
    }
  }

  if (!counting) return { path: url.pathname, source, facets: null, cookie: null };
  // 추적 거부 신호(GPC)를 보내는 브라우저에는 쿠키를 두지 않는다. Google Analytics 를 묻지 않는 기준과 같다
  const tracked = headers.get('sec-gpc') !== '1';
  const visitor = visitorOf(seen, today, source, tracked);
  const facets = [`hour:${String(new Date(now + 9 * 3600e3).getUTCHours()).padStart(2, '0')}`, ...visitor.facets];
  // 접속 환경은 방문자 한 사람에 하루 한 번만 더한다. 화면마다 더하면 많이 본 사람의 환경이 부풀려진다
  if (visitor.counted) {
    const { os, device, browser } = agentOf(agent);
    const country = String(request.cf?.country ?? headers.get('cf-ipcountry') ?? '').toUpperCase();
    const lang = (headers.get('accept-language') ?? '').trim().slice(0, 3).toLowerCase().replace(/[^a-z].*$/, '');
    facets.push(`device:${device}`, `browser:${browser}`, `os:${os}`, `country:${COUNTRY.test(country) ? country : 'ZZ'}`, `lang:${LANG.test(lang) ? lang : 'other'}`);
  }
  return { path: url.pathname, source, facets, cookie: visitor.cookie };
};
