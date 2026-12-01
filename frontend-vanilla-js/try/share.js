'use strict';
// 검사 결과의 읽기 전용 공유 링크. 누르기 전에는 아무것도 서버로 가지 않는다.
// 만들 때마다 무엇이 서버에 남는지 보여 주고 기간을 고르게 한다. 싣는 칸은 frontend-vanilla-js/lib/share-shape.js 가 정한다
import { $, copyText } from '/lib/dom.js';
import { agree, createShare } from '/lib/api.js';
import { slimReport } from '/lib/share-shape.js';
import { countsOf } from './report-export.js';

const dialog = $('share-consent');
const status = $('share-status');

// 창을 띄우고 답을 기다린다. Esc 로 닫으면 만들지 않는 것이다
const ask = (me) => new Promise((done) => {
  $('share-max').textContent = me.share.items;
  $('share-limit').textContent = me.share.active;
  const answer = (value) => () => {
    dialog.close();
    done(value);
  };
  $('share-yes').onclick = answer(true);
  $('share-no').onclick = answer(false);
  dialog.oncancel = () => done(false);
  dialog.showModal();
  // 내용을 듣기 전에 동의 버튼에 닿지 않게 제목에서 읽기 시작한다
  $('share-consent-title').focus();
});

const FAIL = {
  401: '로그인이 끝나 링크를 만들지 못했습니다. 다시 로그인해 주세요.',
  403: '동의가 남지 않아 링크를 만들지 못했습니다.',
  413: '결과가 너무 커서 공유할 수 없습니다. HTML 보고서를 받아 전달해 주세요.',
  429: '공유 링크를 더 만들 수 없습니다. 내 계정에서 쓰지 않는 링크를 지운 뒤 다시 시도해 주세요.',
};

export const init = async (account, latest) => {
  const me = await account;
  const button = $('share-open');
  // 공유 표가 아직 없는 서버나 로그인하지 않은 방문에는 버튼을 보이지 않는다
  if (!me?.configured || !me.user || !me.share) return;
  button.hidden = false;
  button.addEventListener('click', async () => {
    const report = latest();
    if (!report) return;
    $('share-result').hidden = false;
    $('share-link').value = '';
    $('share-badge').value = '';
    if (!(await ask(me))) {
      status.textContent = '공유 링크를 만들지 않았습니다.';
      button.focus();
      return;
    }
    status.textContent = '공유 링크를 만드는 중입니다…';
    if (!(await agree(me.share.consentVersion).catch(() => false))) {
      status.textContent = FAIL[403];
      return;
    }
    const made = await createShare(slimReport(report), countsOf(report).score.score, Number($('share-days').value)).catch(() => null);
    if (!made?.ok) {
      status.textContent = FAIL[made?.status] ?? '공유 링크를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
      return;
    }
    // 링크의 값은 주소의 # 뒤에 둔다. 페이지 요청과 리퍼러에 실리지 않는다
    $('share-link').value = `${location.origin}/shared/#t=${made.body.token}`;
    $('share-badge').value = `[![a11y-lens 자동 검사 점수](${location.origin}/api/share/badge?id=${made.body.id})](${location.origin}/)`;
    status.textContent = `공유 링크를 만들었습니다. ${new Date(made.body.expiresAt).toLocaleString('ko-KR')} 까지 열립니다. 이 주소는 지금만 볼 수 있으니 복사해 두세요.`;
    $('share-link').focus();
    $('share-link').select();
  });
  $('share-copy').addEventListener('click', () => {
    if ($('share-link').value) copyText($('share-link').value, status, '공유 주소를 복사했습니다.');
  });
};
