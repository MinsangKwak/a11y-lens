'use strict';
// ZIP 검사는 회원만 쓴다. 회원이 아닌 사람이 ZIP 을 넣으려 하면 가입을 권하는 창을 띄운다.
// ZIP 은 이 브라우저 안에서 풀고 검사하므로 이것은 화면의 문이다 — 서버가 지키는 한도와는 성격이 다르다.
// 누가 쓸 수 있는지는 서버가 /api/me 의 features.zip 으로 정한다. 승인제를 붙일 때 여기는 고치지 않는다
import { $ } from '/lib/dom.js';
import { fetchMe } from '/lib/api.js';

const dialog = $('member-gate');

const ask = (me) => new Promise((done) => {
  // 제공자가 하나면 바로 그 로그인으로 보내고 검사 화면으로 돌아오게 한다. 여럿이면 고르는 화면으로 보낸다
  const one = me?.providers?.length === 1 ? me.providers[0] : null;
  $('member-gate-yes').href = one ? `/api/auth/login?provider=${encodeURIComponent(one.id)}&next=${encodeURIComponent('/try/')}` : '/account/';
  $('member-gate-no').onclick = () => {
    dialog.close();
    done();
  };
  dialog.oncancel = () => done();
  dialog.showModal();
  // 무엇을 묻는지 듣기 전에 버튼에 닿지 않게 제목에서 읽기 시작한다
  $('member-gate-title').focus();
});

export const init = () => {
  const loading = fetchMe().catch(() => null);
  // 쓸 수 있으면 true. 아니면 창을 띄우고 닫힐 때까지 기다린 뒤 false 를 준다
  return async () => {
    const me = await loading;
    if (me?.user && me.features?.zip) return true;
    await ask(me);
    return false;
  };
};
