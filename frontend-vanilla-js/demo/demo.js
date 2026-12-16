'use strict';
// 데모 4단계의 버튼을 지금 상태에 맞춘다. 빈 보드로 보내 다음에 할 일을 짐작하게 하지 않는다.
// 보드에 줄이 있으면 보드를 열고, 이 탭에 검사 결과만 있으면 그 결과를 보드로 보내며, 둘 다 없으면 예제 결과부터 연다
import { $ } from '/lib/dom.js';
import { currentWork } from '/lib/work.js';
import { read, KEYS } from '/lib/store.js';
import { boardItems, mergeBoard } from '/lib/board.js';
import { t } from '/lib/i18n.js';

const link = $('demo-board');
const kept = mergeBoard([], read(KEYS.board, [])).items.length;
const work = currentWork();
if (kept) {
  link.href = '/board/';
  link.textContent = t('개선 보드 열기 ({0}줄)', { 0: kept });
} else if (work) {
  const ready = boardItems(work.report).length;
  if (ready) {
    link.href = '/board/?import=1';
    link.textContent = t('{0}건을 보드로 보내기', { 0: ready });
  }
}
