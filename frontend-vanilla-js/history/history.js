'use strict';
import { $ } from '/lib/dom.js';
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
  $('empty-note').textContent = records.length ? t('검색어나 검사 방식을 바꿔 다시 찾아보세요.') : t('첫 검사를 마치면 여기에 결과 요약이 표시됩니다.');
  // 검사 전에는 찾기 · 걸러 보기 · 지우기를 접고 예제 검사만 안내한다. 조건에 걸려 비었을 때는 조건을 되돌릴 수 있게 한다
  $('work-toolbar').hidden = !records.length;
  $('work-kept').hidden = $('work-manage').hidden = !records.length;
  $('work-reset').hidden = !records.length;
  $('work-start').hidden = records.length > 0;
  $('work-status').textContent = records.length ? t('{length}개 중 {0}개 작업', { length: records.length, 0: filtered.length }) : t('전체 0건');
};
const confirming = (on) => {
  $('work-confirm').hidden = !on;
  // 지우는 확인은 취소에 먼저 초점을 둔다
  (on ? $('cancel-clear') : $('clear-work')).focus();
};
$('work-query').addEventListener('input', render);
$('work-kind').addEventListener('change', render);
$('work-reset').addEventListener('click', () => {
  $('work-query').value = '';
  $('work-kind').value = 'all';
  render();
  $('work-query').focus();
});
$('clear-work').addEventListener('click', () => confirming(true));
$('cancel-clear').addEventListener('click', () => confirming(false));
$('confirm-clear').addEventListener('click', () => {
  const cleared = clearWork();
  confirming(false);
  render();
  $('work-query').focus();
  $('work-status').textContent = cleared ? t('검사 요약과 비교용 정보, 이 탭의 상세 결과를 지웠습니다. 계정에 저장한 기록은 그대로 있습니다.') : t('브라우저가 기록 삭제를 막고 있습니다. 브라우저의 사이트 데이터 설정을 확인해 주세요.');
});
window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === storageKey(KEYS.recent)) render();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) render();
});
render();
