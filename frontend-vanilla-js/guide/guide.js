'use strict';
// 사용 안내의 기록 삭제. 한 번 더 묻는 단계를 둔다 — 첫 클릭 응답은 되살릴 수 없다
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
  // 확인 단계에서는 취소에 먼저 초점을 둔다. Enter 를 잇달아 눌러도 지워지지 않는다
  (on ? $('clear-cancel') : $('clear')).focus();
};

$('clear').addEventListener('click', () => {
  status.textContent = t('개선 보드, 수동 점검표, 첫 클릭 응답, 최근 검사 요약과 비교 기록, 이 탭의 상세 결과를 지웁니다. 언어 · 화면 색 · 움직임 설정과 방문 분석 동의도 처음으로 돌아갑니다. 계정에 저장한 기록은 그대로 둡니다. 지운 기록은 되살릴 수 없습니다.');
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

