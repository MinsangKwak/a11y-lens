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
  // 열지 못했을 때는 정상 결과의 안내를 가린다
  $('shared-lead').hidden = !report;
  // 안내는 빈 화면의 제목 하나로 한다. 상태 문장은 같은 말을 화면에 두 번 적지 않게 보조기기에만 알린다
  $('shared-status').classList.toggle('visually-hidden', !report);
  if (!report) {
    // 서버가 없다고 답했을 때만 만료 · 삭제로 단정한다. 그 밖의 실패는 다시 시도할 수 있게 한다
    const failed = Boolean(got) && !got.ok && got.status !== 404;
    const unreachable = failed || (!got && /^[A-Za-z0-9_-]{20,64}$/.test(token));
    $('shared-retry').hidden = !unreachable;
    $('shared-empty-title').textContent = unreachable ? t('결과를 불러오지 못했습니다.') : t('공유 결과를 열 수 없습니다.');
    $('shared-empty-note').textContent = unreachable ? t('연결이 끊겼거나 서버가 잠시 답하지 못했습니다. 다시 시도해 주세요.') : t('주소가 불완전하거나 링크가 만료 또는 삭제되었을 수 있습니다. 주소 전체를 복사했는지 확인하세요. 계속 열리지 않으면 공유한 사람에게 새 링크를 요청하세요.');
    $('shared-status').textContent = $('shared-empty-title').textContent;
    return;
  }
  const model = reportModel(report, null, got.body.score);
  $('shared-source').textContent = model.source;
  $('shared-date').textContent = model.date;
  $('shared-state').textContent = model.status;
  // 검사 시각과 같은 한국 시간으로 적는다. 여는 사람의 시간대에 따라 두 시각이 다르게 보이지 않게 한다
  $('shared-expires').textContent = new Date(got.body.expiresAt).toLocaleString(locale, { timeZone: 'Asia/Seoul', hour12: false }) + ' KST';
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
$('shared-retry').addEventListener('click', () => {
  $('shared-status').textContent = t('결과를 불러오는 중입니다…');
  show();
});
window.addEventListener('hashchange', show);
show();
