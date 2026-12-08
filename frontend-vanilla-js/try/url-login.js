'use strict';
import { $ } from '/lib/dom.js';
import { t } from '/lib/i18n.js';

// 대상 주소를 다른 탭에 보내거나 저장하지 않고 로그인만 별도 탭에서 마친다.
export function watchUrlLogin(homeAddress, refresh, say) {
  const form = $('url-form');
  const address = $('url');
  const recheck = $('url-login-refresh');
  let waiting = false;
  let resumeAddress = null;
  let checking = false;
  let leftTab = false;
  const inUrlStep = () => !$('kind-url').hidden && !$('step-source').hidden;
  recheck.hidden = false;

  function clear() {
    waiting = false;
    resumeAddress = null;
    $('url-login-note').hidden = true;
  }

  $('url-login').addEventListener('click', () => {
    waiting = true;
    resumeAddress = homeAddress && address.value === homeAddress ? homeAddress : null;
    $('url-login-note').hidden = false;
    recheck.hidden = false;
  });
  address.addEventListener('input', clear);
  $('back-scope').addEventListener('click', clear);
  for (const radio of document.querySelectorAll('input[name="kind"]')) radio.addEventListener('change', clear);

  async function check(manual) {
    if (!inUrlStep() || checking || (!manual && !waiting && form.hidden) || $('run-url').disabled) return;
    const signedBefore = !form.hidden;
    checking = true;
    try {
      const signedIn = await refresh();
      if (!inUrlStep()) return;
      if (!signedIn) {
        if (manual || signedBefore) say(t('로그인 상태를 확인할 수 없습니다. 로그인 탭에서 완료한 뒤 다시 확인해 주세요.'));
        return;
      }
      if (!waiting) {
        if (manual) address.focus();
        return;
      }
      const proceed = resumeAddress && address.value === resumeAddress;
      clear();
      address.focus();
      if (proceed) form.requestSubmit();
      else say(t('로그인했습니다. 검사할 주소를 확인한 뒤 검사하기를 누르세요.'));
    } finally {
      checking = false;
    }
  }
  recheck.addEventListener('click', () => check(true));
  const leave = () => { leftTab = true; };
  const back = () => {
    if (!leftTab || document.hidden) return;
    leftTab = false;
    check(false);
  };
  window.addEventListener('blur', leave);
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); else back(); });
  window.addEventListener('pageshow', (event) => { if (event.persisted) check(false); });
}
