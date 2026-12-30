'use strict';
// view-tabs.js — 한 화면의 묶음을 탭으로 나눠 한 번에 한 갈래만 보인다.
// 탭 줄(.view-tabs)의 버튼은 data-show, 묶음은 data-view 로 짝을 짓는다. 고른 탭은 주소의 ?tab= 에 남는다.
// 묶음의 hidden 속성은 화면 스크립트가 쓰므로 건드리지 않고 view-off 클래스로만 가린다

export const viewTabs = (bar) => {
  if (!bar) return () => {};
  const buttons = [...bar.querySelectorAll('[data-show]')];
  const names = buttons.map((button) => button.dataset.show);
  const parts = [...document.querySelectorAll('[data-view]')];
  const show = (name, keep = true) => {
    const now = names.includes(name) ? name : names[0];
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.show === now));
    for (const part of parts) part.classList.toggle('view-off', part.dataset.view !== now);
    if (!keep) return;
    const next = new URL(location.href);
    if (now === names[0]) next.searchParams.delete('tab');
    else next.searchParams.set('tab', now);
    history.replaceState(null, '', next);
  };
  // 주소의 # 이 다른 탭 안의 자리를 가리키면 그 탭을 연다
  const fromHash = () => {
    const target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
    const part = target?.closest('[data-view]');
    if (!part) return false;
    show(part.dataset.view);
    target.scrollIntoView({ block: 'start' });
    return true;
  };
  for (const button of buttons) button.addEventListener('click', () => show(button.dataset.show));
  // 화면 안의 # 링크가 가려진 탭을 가리켜도 따라간다
  addEventListener('hashchange', fromHash);
  if (!fromHash()) show(new URL(location.href).searchParams.get('tab'), false);
  return show;
};
