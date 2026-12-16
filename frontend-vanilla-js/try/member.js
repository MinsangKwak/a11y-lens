'use strict';
// ZIP 검사는 회원만 쓴다. 회원이 아닌 사람이 ZIP 을 넣으려 하면 가입을 권하는 창을 띄운다.
// ZIP 은 이 브라우저 안에서 풀고 검사하므로 이것은 화면의 문이다 — 서버가 지키는 한도와는 성격이 다르다.
// 누가 쓸 수 있는지는 서버가 /api/me 의 features.zip 으로 정한다. 승인제를 붙일 때 여기는 고치지 않는다
import { $ } from '/lib/dom.js';

const dialog = $('member-gate');

// 제공자가 하나면 바로 그 로그인으로 보내고 ZIP 선택으로 돌아오게 한다. 여럿이면 고르는 화면으로 보낸다
const loginHref = (me) => {
  const one = me?.providers?.length === 1 ? me.providers[0] : null;
  return one ? `/api/auth/login?provider=${encodeURIComponent(one.id)}&next=${encodeURIComponent('/try/?kind=zip')}` : '/account/';
};

const ask = (me) => new Promise((done) => {
  $('member-gate-yes').href = loginHref(me);
  $('member-gate-no').onclick = () => {
    dialog.close();
    done();
  };
  dialog.oncancel = () => done();
  dialog.showModal();
  // 무엇을 묻는지 듣기 전에 버튼에 닿지 않게 제목에서 읽기 시작한다
  $('member-gate-title').focus();
});

export const init = (account) => {
  // 파일을 고르기 전에 조건을 알린다. 회원이 아니면 놓는 자리 대신 로그인 안내를 보여 주고, 로그인했으면 "로그인 필요" 표시를 뗀다
  account.then((me) => {
    const member = Boolean(me?.user && me.features?.zip);
    $('zip-gate').hidden = member;
    $('drop-zip').hidden = !member;
    $('zip-limits').hidden = !member;
    $('zip-login').href = loginHref(me);
    for (const need of document.querySelectorAll('[data-need-login]')) need.hidden = Boolean(me?.user);
    if (me?.user) $('kind-terms').hidden = true;
  });
  // 쓸 수 있으면 true. 아니면 창을 띄우고 닫힐 때까지 기다린 뒤 false 를 준다
  return async () => {
    const me = await account;
    if (me?.user && me.features?.zip) return true;
    await ask(me);
    return false;
  };
};
