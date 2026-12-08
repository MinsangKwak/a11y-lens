'use strict';
import { $, el } from '/lib/dom.js';
import { recentWork, appendWorkRows } from '/lib/work.js';
import { clearWork, KEYS, storageKey } from '/lib/store.js';
import { t } from '/lib/i18n.js';

const render = () => {
  const query = $('work-query').value.trim().toLocaleLowerCase('ko-KR');
  const kind = $('work-kind').value;
  const records = recentWork();
  const filtered = records.filter((item) => (kind === 'all' || item.kind === kind) && item.name.toLocaleLowerCase('ko-KR').includes(query));
  appendWorkRows($('work-list'), filtered);
  $('work-empty').hidden = filtered.length > 0;
  $('work-list').hidden = !filtered.length;
  $('empty-title').textContent = records.length ? t('조건에 맞는 작업이 없습니다.') : t('아직 마친 검사가 없습니다.');
  $('empty-note').textContent = records.length ? t('검색어나 검사 방식을 바꿔 다시 찾아보세요.') : t('첫 검사를 마치면 실제 결과 요약이 여기에 나타납니다.');
  $('clear-work').disabled = !records.length;
  $('work-status').textContent = t('{length}개 중 {0}개 작업', { length: records.length, 0: filtered.length });
};
const confirming = (on) => {
  $('work-confirm').hidden = !on;
  (on ? $('confirm-clear') : $('clear-work')).focus();
};
$('work-query').addEventListener('input', render);
$('work-kind').addEventListener('change', render);
$('clear-work').addEventListener('click', () => confirming(true));
$('cancel-clear').addEventListener('click', () => confirming(false));
$('confirm-clear').addEventListener('click', () => {
  const cleared = clearWork();
  confirming(false);
  render();
  $('work-query').focus();
  $('work-status').textContent = cleared ? t('검사 요약과 이 탭의 상세 결과를 지웠습니다. 계정에 저장한 기록은 그대로 있습니다.') : t('브라우저가 기록 삭제를 막고 있습니다. 브라우저의 사이트 데이터 설정을 확인해 주세요.');
});
window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === storageKey(KEYS.recent)) render();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) render();
});
render();
