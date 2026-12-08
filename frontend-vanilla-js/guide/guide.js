'use strict';
// 사용 안내의 기록 삭제. 한 번 더 묻는 단계를 둔다 — 첫클릭 응답은 되살릴 수 없다
import { $ } from '/lib/dom.js';
import { clear, count } from '/lib/store.js';
import { t } from '/lib/i18n.js';

const status = $('clear-status');

const showCount = () => {
  const n = count();
  $('records-count').textContent = n ? t('이 브라우저에 남은 기록이 있습니다.') : t('이 브라우저에 남은 기록이 없습니다.');
  $('clear').disabled = n === 0;
};

const confirming = (on) => {
  $('clear').hidden = on;
  $('clear-confirm').hidden = !on;
  $('clear-cancel').hidden = !on;
  (on ? $('clear-confirm') : $('clear')).focus();
};

$('clear').addEventListener('click', () => {
  status.textContent = t('첫클릭·수동 점검표·최근 검사 요약과 이 탭의 상세 결과, 움직임 설정을 지웁니다. 되돌릴 수 없습니다.');
  confirming(true);
});
$('clear-cancel').addEventListener('click', () => {
  status.textContent = t('지우지 않았습니다.');
  confirming(false);
});
$('clear-confirm').addEventListener('click', () => {
  status.textContent = clear() ? t('이 브라우저의 기록을 지웠습니다.') : t('저장소에 접근하지 못했습니다. 브라우저 설정에서 이 사이트의 데이터를 지워 주세요.');
  showCount();
  $('clear').hidden = false;
  $('clear-confirm').hidden = true;
  $('clear-cancel').hidden = true;
  // 지운 뒤 기록이 없으면 "기록 지우기" 가 비활성이라 초점을 받지 못한다. 결과 문장으로 초점을 옮긴다
  status.tabIndex = -1;
  status.focus();
});

showCount();

