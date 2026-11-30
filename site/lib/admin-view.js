'use strict';
// 운영 수치를 화면에 쓸 글자로 바꾼다. DOM 을 다루지 않아 node 에서 그대로 시험한다

const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const count = (value) => number(value).toLocaleString('ko-KR');

export const megabytes = (bytes) => `${(number(bytes) / 1e6).toFixed(1)}MB`;

// 유입 표시를 사람이 읽는 말로. 주소에 붙인 from 값은 그대로 보여 준다
export const sourceLabel = (source) => {
  if (source === 'direct') return '바로 열기(주소 입력 · 즐겨찾기 · 앱)';
  if (typeof source === 'string' && source.startsWith('ref:')) return source === 'ref:other' ? '다른 사이트의 링크' : `${source.slice(4)}의 링크`;
  return `from=${source}`;
};

const JOB_STATUS = { succeeded: '성공', failed: '실패', running: '실행 중', starting: '시작하는 중' };

export const jobStatus = (job) => {
  if (!job.active) return '꺼짐';
  if (!job.status) return '아직 실행 전';
  return JOB_STATUS[job.status] ?? job.status;
};

const when = (iso) => {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
};

const weekLabel = (iso) => {
  const [, month, day] = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(iso)) ?? [];
  return month ? `${Number(month)}. ${Number(day)}. 주` : String(iso);
};

// 날짜별 표에 보여 줄 날 수. 그보다 긴 추이는 주 단위 표가 맡는다
const RECENT_DAYS = 14;

export const adminView = (stats) => {
  const byDay = Array.isArray(stats.byDay) ? stats.byDay : [];
  const recent = byDay.slice(-RECENT_DAYS);
  const peak = Math.max(1, ...recent.map((day) => number(day.views)));
  const byWeek = Array.isArray(stats.byWeek) ? stats.byWeek : [];
  const weekPeak = Math.max(1, ...byWeek.map((week) => number(week.entries)));
  return {
    figures: [
      [`유입(${number(stats.days)}일)`, count(stats.entries)],
      [`화면 조회(${number(stats.days)}일)`, count(stats.views)],
      ['가입 계정', count(stats.accounts)],
      [`새 가입(${number(stats.days)}일)`, count(stats.accountsNew)],
      [`주소 검사(${number(stats.days)}일)`, count(stats.scans)],
      [`파일 검사 저장(${number(stats.days)}일)`, count(stats.files)],
      ['보관 중인 주소 검사', count(stats.urlScans)],
      ['보관 중인 파일 검사', count(stats.fileScans)],
      ['저장한 원본', megabytes(stats.storedBytes)],
    ],
    note: number(stats.entries) > 0 ? `유입 대비 새 가입은 ${((number(stats.accountsNew) / number(stats.entries)) * 100).toFixed(1)}%입니다.` : '유입이 생기면 가입 비율을 함께 보여 줍니다.',
    // 최근 날짜가 위로 오게 한다
    // 최근 주가 위로 오게 한다. 검사는 주소 검사와 파일 검사 저장을 더한 수다
    weeks: byWeek.map((week) => ({
      label: weekLabel(week.week), views: count(week.views), entries: count(week.entries), signups: count(week.signups),
      rate: number(week.entries) > 0 ? `${((number(week.signups) / number(week.entries)) * 100).toFixed(1)}%` : '-',
      scans: count(number(week.scans) + number(week.files)), share: number(week.entries) / weekPeak,
    })).reverse(),
    days: recent.map((day) => ({ label: String(day.day), views: count(day.views), entries: count(day.entries), share: number(day.views) / peak })).reverse(),
    sources: (stats.bySource ?? []).map((item) => ({ label: sourceLabel(item.source), hits: count(item.hits) })),
    paths: (stats.byPath ?? []).map((item) => ({ label: String(item.path), hits: count(item.hits) })),
    jobs: (stats.jobs ?? []).map((job) => ({ name: String(job.name), status: jobStatus(job), last: when(job.last) })),
  };
};
