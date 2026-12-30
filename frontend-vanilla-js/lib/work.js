'use strict';
import { read, write, readSession, writeSession, KEYS, SESSION_KEYS } from './store.js';
import { el, tag } from './dom.js';
import { t, locale } from './i18n.js';

const WORK_KINDS = { zip: t('ZIP 검사'), html: t('HTML 검사'), sample: t('예제 검사'), url: t('주소 검사') };
const MAX_RECENT = 12;
const isReport = (report) => report?.tool === 'a11y-lens' && typeof report.source === 'string'
  && typeof report.options?.contrast?.minNormal === 'number' && typeof report.options?.contrast?.minLarge === 'number'
  && typeof report.scope?.contrast === 'boolean' && typeof report.scope?.axe === 'boolean'
  && typeof report.checks?.contrast === 'boolean' && typeof report.checks?.axe === 'boolean'
  && Array.isArray(report.findings) && Array.isArray(report.errors)
  && (!report.axe || (Array.isArray(report.axe.issues) && Array.isArray(report.axe.review)));

export const recentWork = () => {
  const list = read(KEYS.recent, []);
  return (Array.isArray(list) ? list : []).filter((item) => item && typeof item.id === 'string'
    && typeof item.name === 'string' && Object.hasOwn(WORK_KINDS, item.kind)
    && Number.isFinite(Date.parse(item.at)) && ['fail', 'issues', 'review'].every((key) => Number.isSafeInteger(item[key]) && item[key] >= 0)).slice(0, MAX_RECENT);
};

export const currentWork = () => {
  const work = readSession(SESSION_KEYS.work, null);
  if (!work || !isReport(work.report) || !Object.hasOwn(WORK_KINDS, work.kind) || typeof work.key !== 'string' || typeof work.id !== 'string') return null;
  if (work.before && !isReport(work.before)) return null;
  return { ...work, probe: Array.isArray(work.probe) ? work.probe : [] };
};

const displayName = (source, kind) => {
  if (kind === 'url') {
    try { const url = new URL(source.includes('://') ? source : `https://${source}`); return url.host + url.pathname; } catch { return t('주소 검사'); }
  }
  return source.split(/[\\/]/).pop().slice(0, 180) || WORK_KINDS[kind];
};

export const rememberWork = ({ id, key, kind, report, before, probe }) => {
  const summary = {
    id, kind, name: displayName(report.source, kind), at: report.scannedAt, status: report.status,
    fail: report.findings.filter((item) => item.verdict === 'fail').length,
    issues: report.axe?.issues?.filter((item) => item.verdict === 'fail').length ?? 0,
    review: report.findings.filter((item) => item.verdict === 'undeterminable').length + (report.axe?.review?.length ?? 0),
    contrast: report.scope.contrast, axe: report.scope.axe,
    checkedContrast: report.checks.contrast, checkedAxe: report.checks.axe,
    noContrastText: report.checks.contrast && report.scanned === 0,
    stylesMissing: Math.max(0, (report.fetch?.stylesFound ?? 0) - (report.fetch?.stylesApplied ?? 0)),
  };
  // 오래 남는 기록에는 원본·선택자·문구·주소의 질의 문자열을 넣지 않는다.
  const saved = write(KEYS.recent, [summary, ...recentWork().filter((item) => item.id !== id)].slice(0, MAX_RECENT));
  // 상세 결과만 같은 탭에서 이어 본다. 원본 HTML·CSS·ZIP과 화면 캡처는 저장하지 않는다.
  // 실패한 검사에는 이어 볼 상세가 없다. 앞서 마친 검사의 상세를 그대로 둔다
  const resumed = report.status === 'failed' || writeSession(SESSION_KEYS.work, { id, key, kind, report, before, probe });
  return { saved, resumed };
};

export const appendWorkRows = (list, records, activeId = currentWork()?.id) => {
  list.replaceChildren();
  for (const work of records) {
    const row = el('li', 'work-row');
    row.append(el('span', 'work-symbol', work.kind === 'zip' ? 'ZIP' : work.kind === 'url' ? t('주소') : work.kind === 'sample' ? t('예제') : 'HTML'));
    const main = el('div');
    // 같은 탭에 상세 결과가 남은 항목과 요약만 남은 항목은 누를 때 일어나는 일이 다르다. 이름 옆에 적어 구별한다
    const resume = activeId === work.id;
    const name = el('span', 'work-name', work.name + ' ');
    name.append(tag(resume ? 'missing' : '', resume ? t('상세 결과 보기 가능') : t('요약만 저장됨')));
    main.append(name);
    const at = new Date(work.at).toLocaleString(locale, { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const failed = work.status === 'failed';
    const status = work.status === 'limited' ? t(' · 초기 문서만 검사됨') : failed ? t(' · 검사 실패') : work.status !== 'complete' ? t(' · 검사 일부 실패') : '';
    main.append(el('span', 'work-meta', `${WORK_KINDS[work.kind]} · ${at}${status}`));
    row.append(main);
    const counts = el('div', 'work-counts');
    // 실패한 검사의 0건은 통과가 아니다. 건수 대신 실패만 적는다
    if (failed) counts.append(tag('fail', t('실패 · 건수 없음')));
    else if (work.noContrastText) counts.append(tag('unknown', t('명암비 측정 대상 없음')));
    else if (work.contrast) counts.append(tag(work.fail || work.checkedContrast === false ? 'fail' : '', work.checkedContrast === false ? t('명암비 실행 실패') : t('명암비 미달 {fail}', { fail: work.fail })));
    if (!failed) {
      if (work.axe) counts.append(tag(work.issues || work.checkedAxe === false ? 'fail' : '', work.checkedAxe === false ? t('규칙 실행 실패') : t('규칙 위반 {issues}', { issues: work.issues })));
      if (work.stylesMissing) counts.append(tag('unknown', t('스타일 미반영 {stylesMissing}', { stylesMissing: work.stylesMissing })));
      counts.append(tag(work.review ? 'unknown' : '', t('직접 확인 {review}', { review: work.review })));
    }
    row.append(counts);
    const link = el('a', 'work-open', resume ? t('검사 결과 보기') : t('다시 검사'));
    link.href = resume ? '/try/?resume=1' : `/try/?kind=${work.kind}`;
    link.setAttribute('aria-label', `${link.textContent} · ${work.name}`);
    row.append(link);
    list.append(row);
  }
};
