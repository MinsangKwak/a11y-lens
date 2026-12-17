'use strict';
import { t, locale } from './i18n.js';
// 운영 수치를 화면에 쓸 글자로 바꾼다. DOM 을 다루지 않아 node 에서 그대로 시험한다

const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const count = (value) => number(value).toLocaleString(locale);

export const megabytes = (bytes) => `${(number(bytes) / 1e6).toFixed(1)}MB`;

// 유입 표시를 사람이 읽는 말로. 주소에 붙인 from 값은 그대로 보여 준다
export const sourceLabel = (source) => {
  if (source === 'direct') return t('바로 열기(주소 입력 · 즐겨찾기 · 앱)');
  if (typeof source === 'string' && source.startsWith('ref:')) return source === 'ref:other' ? t('다른 사이트의 링크') : t('{0}의 링크', { 0: source.slice(4) });
  return `from=${source}`;
};

const JOB_STATUS = { succeeded: t('성공'), failed: t('실패'), running: t('실행 중'), starting: t('시작하는 중') };

export const jobStatus = (job) => {
  if (!job.active) return t('꺼짐');
  if (!job.status) return t('아직 실행 전');
  return JOB_STATUS[job.status] ?? job.status;
};

const when = (iso) => {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
};

const weekLabel = (iso) => {
  const [, month, day] = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(iso)) ?? [];
  return month ? t('{0}. {1}. 주', { 0: Number(month), 1: Number(day) }) : String(iso);
};

// AI 답변 도구가 보내는 로봇. 이름은 Worker 가 고른 그대로 온다(backend-cloudflare-workers/lib/visits.js 의 ROBOTS)
const AI_BOTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-CloudVertexBot', 'GoogleOther', 'Applebot-Extended', 'meta-externalagent', 'Amazonbot', 'Bytespider', 'CCBot', 'DuckAssistBot', 'MistralAI-User', 'cohere-ai', 'YouBot', 'Diffbot'];
const SEARCH_BOTS = ['Googlebot', 'bingbot', 'Yeti', 'Daum', 'Baiduspider', 'YandexBot', 'DuckDuckBot', 'Applebot'];
// AI 답변 도구의 화면에서 링크를 눌러 온 유입. 호스트 이름의 끝으로 가른다
const AI_HOSTS = ['chatgpt.com', 'chat.openai.com', 'perplexity.ai', 'claude.ai', 'gemini.google.com', 'copilot.microsoft.com', 'you.com', 'phind.com', 'wrtn.ai', 'clova-x.naver.com', 'deepseek.com', 'grok.com'];

export const isAiSource = (source) => typeof source === 'string' && source.startsWith('ref:') && AI_HOSTS.some((host) => source.slice(4) === host || source.slice(4).endsWith(`.${host}`));

export const botKind = (name) => (AI_BOTS.includes(name) ? t('AI') : SEARCH_BOTS.includes(name) ? t('검색') : name === 'other' ? t('그 밖') : t('링크 미리보기'));

const named = (type, code) => {
  try { return new Intl.DisplayNames(locale, { type }).of(code) ?? code; } catch { return code; }
};

const DEVICES = { desktop: t('컴퓨터'), mobile: t('휴대폰'), tablet: t('태블릿') };
const GAPS = { 1: t('하루 만에'), '2-7': t('2~7일 만에'), '8-30': t('8~30일 만에'), '31plus': t('31일 넘어서') };

// 합계의 이름을 사람이 읽는 말로. 모르는 이름은 그대로 보여 준다
export const facetLabel = (kind, key) => {
  if (kind === 'country') return key === 'ZZ' ? t('알 수 없음') : `${named('region', key)} (${key})`;
  if (kind === 'lang') return key === 'other' ? t('알 수 없음') : `${named('language', key)} (${key})`;
  if (kind === 'device') return DEVICES[key] ?? key;
  if (kind === 'gap') return GAPS[key] ?? key;
  if (kind === 'hour') return t('{0}시', { 0: key });
  if (kind === 'bot') return key === 'other' ? t('이름을 모르는 로봇') : key;
  return key === 'other' ? t('그 밖') : key;
};

// 날짜별 표에 보여 줄 날 수. 그보다 긴 추이는 주 단위 표가 맡는다
const RECENT_DAYS = 14;

export const adminView = (stats) => {
  const byDay = Array.isArray(stats.byDay) ? stats.byDay : [];
  const recent = byDay.slice(-RECENT_DAYS);
  const peak = Math.max(1, ...recent.map((day) => number(day.views)));
  const byWeek = Array.isArray(stats.byWeek) ? stats.byWeek : [];
  const weekPeak = Math.max(1, ...byWeek.map((week) => number(week.entries)));
  const facets = stats.facets && typeof stats.facets === 'object' ? stats.facets : {};
  // 한 갈래의 합계를 이름 · 횟수 · 비중으로. 시각은 00시부터, 나머지는 많은 순서로 온 그대로 둔다
  const facet = (kind) => {
    const items = Array.isArray(facets[kind]) ? [...facets[kind]] : [];
    if (kind === 'hour') items.sort((a, b) => String(a.key).localeCompare(String(b.key)));
    const total = items.reduce((sum, item) => sum + number(item.hits), 0);
    return items.map((item) => ({ label: facetLabel(kind, String(item.key)), hits: count(item.hits), share: total > 0 ? `${((number(item.hits) / total) * 100).toFixed(1)}%` : '-' }));
  };
  const visitorsOn = new Map((stats.visitorsByDay ?? []).map((day) => [String(day.day), day]));
  const visitorsIn = new Map((stats.visitorsByWeek ?? []).map((week) => [String(week.week), number(week.visitors)]));
  // 방문자 집계를 시작하기 전의 날은 0 이 아니라 빈칸이다
  const visitorCell = (day, value) => (stats.visitorsSince && String(day) >= String(stats.visitorsSince) ? count(value) : t('집계 전'));
  const counted = stats.visitorsSince !== undefined && stats.visitorsSince !== null;
  // 오늘 줄은 날짜별 집계에 오늘 날짜가 있을 때만 수치다. 없으면 아직 들어온 것이 없는 날이다
  const todayRow = byDay.find((day) => String(day.day) === String(stats.today));
  // 방문자를 세기 시작한 주에는 그 주의 며칠만 집계됐는지 함께 적는다
  const daysCounted = counted ? byDay.filter((day) => String(day.day) >= String(stats.visitorsSince)).length : 0;
  const failedJobs = (stats.jobs ?? []).filter((job) => job.active && job.status === 'failed');
  const facetTotal = (kind) => (Array.isArray(facets[kind]) ? facets[kind] : []).reduce((sum, item) => sum + number(item.hits), 0);
  // 방문자를 세기 시작한 날부터의 조회만 방문자 수로 나눈다
  const viewsCounted = counted ? byDay.filter((day) => String(day.day) >= String(stats.visitorsSince)).reduce((sum, day) => sum + number(day.views), 0) : 0;
  const aiSources = (stats.bySource ?? []).filter((item) => isAiSource(item.source));
  return {
    // 방문자 수. web-visitors.sql 을 적용하지 않은 DB 에서는 비어 있다
    visitors: counted ? [
      [t('오늘 방문자'), count(stats.visitorsToday)],
      [t('이번 주 방문자'), count(stats.visitorsWeek)],
      [t('이번 달 방문자'), count(stats.visitorsMonth)],
      [t('처음 온 방문자({0}일)', { 0: number(stats.days) }), count(stats.visitorsNew)],
      [t('다시 온 방문자({0}일)', { 0: number(stats.days) }), count(stats.visitorsBack)],
      [t('방문자 한 명이 하루에 본 화면'), number(stats.visitors) > 0 ? (viewsCounted / number(stats.visitors)).toFixed(1) : '-'],
      [t('추적 거부 브라우저의 유입({0}일)', { 0: number(stats.days) }), count(stats.untracked)],
      [t('운영자 조회({0}일)', { 0: number(stats.days) }), count(stats.internalViews)],
    ] : [],
    visitorNote: counted ? t('방문자는 {0}부터 셉니다. 그 전의 화면 조회와 유입은 아래 표에 그대로 나오고, 방문자 수와 접속 환경은 기록이 없어 ‘집계 전’으로 적습니다.', { 0: String(stats.visitorsSince) }) : t('방문자 집계가 아직 없습니다. DB 에 web-visitors.sql 을 적용하고 시행일이 지나면 이 자리에 나옵니다.'),
    countries: facet('country'), devices: facet('device'), browsers: facet('browser'), systems: facet('os'), languages: facet('lang'), hours: facet('hour'), gaps: facet('gap'),
    bots: (Array.isArray(facets.bot) ? facets.bot : []).map((item) => ({ label: facetLabel('bot', String(item.key)), kind: botKind(String(item.key)), hits: count(item.hits) })),
    aiBotHits: count((Array.isArray(facets.bot) ? facets.bot : []).filter((item) => AI_BOTS.includes(String(item.key))).reduce((sum, item) => sum + number(item.hits), 0)),
    aiSources: aiSources.map((item) => ({ label: sourceLabel(item.source), hits: count(item.hits) })),
    providers: (stats.providers ?? []).map((item) => ({ label: String(item.key), hits: count(item.hits) })),
    features: counted ? [
      { label: t('검사한 계정({0}일)', { 0: number(stats.days) }), hits: count(stats.activeAccounts) },
      { label: t('열려 있는 공유 링크'), hits: count(stats.shares) },
      { label: t('쓰는 중인 API 키'), hits: count(stats.apiKeys) },
      { label: t('API 호출({0}일)', { 0: number(stats.days) }), hits: count(stats.apiCalls) },
      { label: t('재검사 목록에 올린 주소'), hits: count(stats.watches) },
    ] : [],
    // 오늘 · 기간 누계 · 지금 보관 중은 재는 때가 달라 묶음을 가른다. 단위는 값에 붙인다
    today: [
      [t('오늘 방문자 · 브라우저 기준'), counted ? t('{0}명', { 0: count(stats.visitorsToday) }) : t('집계 전')],
      [t('오늘 유입'), t('{0}회', { 0: count(todayRow?.entries) })],
      [t('오늘 화면 조회'), t('{0}회', { 0: count(todayRow?.views) })],
      [daysCounted > 0 && daysCounted < 7 ? t('이번 주 방문자 · 집계 {0}일', { 0: daysCounted }) : t('이번 주 방문자'), counted ? t('{0}명', { 0: count(stats.visitorsWeek) }) : t('집계 전')],
    ],
    jobAlert: failedJobs.length ? t('보관 작업 {0}건 실패 · 마지막 실행 {1}', { 0: failedJobs.length, 1: when(failedJobs[0].last) }) : '',
    figures: [
      [t('유입'), t('{0}회', { 0: count(stats.entries) })],
      [t('화면 조회'), t('{0}회', { 0: count(stats.views) })],
      [t('새 가입'), t('{0}계정', { 0: count(stats.accountsNew) })],
      [t('주소 검사'), t('{0}회', { 0: count(stats.scans) })],
      [t('파일 검사 저장'), t('{0}회', { 0: count(stats.files) })],
    ],
    kept: [
      [t('가입 계정'), t('{0}계정', { 0: count(stats.accounts) })],
      [t('보관 중인 주소 검사'), t('{0}건', { 0: count(stats.urlScans) })],
      [t('보관 중인 파일 검사'), t('{0}건', { 0: count(stats.fileScans) })],
      [t('저장한 원본'), megabytes(stats.storedBytes)],
    ],
    period: t('최근 {0}일 동안 더한 값입니다.', { 0: number(stats.days) }),
    countriesTotal: counted ? t('{0}부터 집계 · 합계 {1}건 · 알 수 없음 포함', { 0: String(stats.visitorsSince), 1: count(facetTotal('country')) }) : '',
    sourcesTotal: t('최근 {0}일 · 합계 {1}회', { 0: number(stats.days), 1: count(stats.entries) }),
    note: number(stats.entries) > 0 ? t('유입 대비 새 가입은 {0}%입니다.', { 0: ((number(stats.accountsNew) / number(stats.entries)) * 100).toFixed(1) }) : t('유입이 생기면 가입 비율을 함께 보여 줍니다.'),
    // 최근 날짜가 위로 오게 한다
    // 최근 주가 위로 오게 한다. 검사는 주소 검사와 파일 검사 저장을 더한 수다
    weeks: byWeek.map((week) => ({
      label: weekLabel(week.week), views: count(week.views), entries: count(week.entries), signups: count(week.signups),
      visitors: visitorsIn.has(String(week.week)) ? count(visitorsIn.get(String(week.week))) : t('집계 전'),
      rate: number(week.entries) > 0 ? `${((number(week.signups) / number(week.entries)) * 100).toFixed(1)}%` : '-',
      scans: count(number(week.scans) + number(week.files)), share: number(week.entries) / weekPeak,
    })).reverse(),
    days: recent.map((day) => ({
      label: String(day.day), views: count(day.views), entries: count(day.entries), share: number(day.views) / peak,
      visitors: visitorCell(day.day, visitorsOn.get(String(day.day))?.visitors), fresh: visitorCell(day.day, visitorsOn.get(String(day.day))?.fresh),
    })).reverse(),
    sources: (stats.bySource ?? []).map((item) => ({ label: sourceLabel(item.source), hits: count(item.hits) })),
    paths: (stats.byPath ?? []).map((item) => ({ label: String(item.path), hits: count(item.hits) })),
    jobs: (stats.jobs ?? []).map((job) => ({ name: String(job.name), status: jobStatus(job), last: when(job.last) })),
  };
};
