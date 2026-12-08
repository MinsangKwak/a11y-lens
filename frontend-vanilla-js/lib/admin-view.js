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
      [t('유입({0}일)', { 0: number(stats.days) }), count(stats.entries)],
      [t('화면 조회({0}일)', { 0: number(stats.days) }), count(stats.views)],
      [t('가입 계정'), count(stats.accounts)],
      [t('새 가입({0}일)', { 0: number(stats.days) }), count(stats.accountsNew)],
      [t('주소 검사({0}일)', { 0: number(stats.days) }), count(stats.scans)],
      [t('파일 검사 저장({0}일)', { 0: number(stats.days) }), count(stats.files)],
      [t('보관 중인 주소 검사'), count(stats.urlScans)],
      [t('보관 중인 파일 검사'), count(stats.fileScans)],
      [t('저장한 원본'), megabytes(stats.storedBytes)],
    ],
    note: number(stats.entries) > 0 ? t('유입 대비 새 가입은 {0}%입니다.', { 0: ((number(stats.accountsNew) / number(stats.entries)) * 100).toFixed(1) }) : t('유입이 생기면 가입 비율을 함께 보여 줍니다.'),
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
