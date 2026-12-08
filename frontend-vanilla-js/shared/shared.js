'use strict';
// 공유받은 검사 결과를 읽기 전용으로 보여 준다. 링크의 값은 주소의 # 뒤에서 읽는다.
// 서버가 준 결과도 그대로 믿지 않고 같은 함수(slimReport)로 한 번 더 추린 뒤 글자로만 그린다
import { $, el } from '/lib/dom.js';
import { readShare } from '/lib/api.js';
import { slimReport, SHARE_MAX_ITEMS } from '/lib/share-shape.js';
import { reportModel, renderReportInto } from '/try/report-export.js';
import { t, locale } from '/lib/i18n.js';

const show = async () => {
  const token = new URLSearchParams(location.hash.slice(1)).get('t') ?? '';
  const got = /^[A-Za-z0-9_-]{20,64}$/.test(token) ? await readShare(token).catch(() => null) : null;
  const report = got?.ok ? slimReport(got.body.report) : null;
  $('paper').hidden = !report;
  $('shared-empty').hidden = Boolean(report);
  if (!report) {
    $('shared-status').textContent = got && !got.ok && got.status !== 404 ? t('결과를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.') : t('이 링크로는 결과를 볼 수 없습니다.');
    return;
  }
  const model = reportModel(report);
  $('shared-source').textContent = model.source;
  $('shared-date').textContent = model.date;
  $('shared-state').textContent = model.status;
  $('shared-expires').textContent = new Date(got.body.expiresAt).toLocaleString(locale);
  $('shared-summary').replaceChildren(...model.summary.map((line) => el('p', '', line)));
  // 목록은 정해진 수까지만 실린다. 잘렸으면 그렇게 말한다
  const listed = report.findings.length;
  const total = report.counts.fail + report.counts.undeterminable;
  $('shared-cut').hidden = listed < SHARE_MAX_ITEMS;
  $('shared-cut').textContent = t('목록은 종류마다 {SHARE_MAX_ITEMS}줄까지만 공유됩니다. 명암비는 기준 미달 {fail}건 · 직접 확인 {undeterminable}건 중 {0}줄이 아래에 있습니다.', { SHARE_MAX_ITEMS, fail: report.counts.fail, undeterminable: report.counts.undeterminable, 0: Math.min(listed, total) });
  $('report-foot').textContent = model.footer;
  renderReportInto($('report-body'), model);
  document.title = t('{source} · 공유받은 검사 결과 · A11y Lens', { source: model.source });
  $('shared-status').textContent = t('공유받은 결과를 열었습니다.');
};
window.addEventListener('hashchange', show);
show();
