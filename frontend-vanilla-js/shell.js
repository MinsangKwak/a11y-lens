'use strict';
import { read, write, remove, KEYS } from '/lib/store.js';
import { t } from '/lib/i18n.js';

const header = document.getElementById('site-header');
const toggle = document.getElementById('menu-toggle');
const nav = document.getElementById('site-nav');
if (header && toggle && nav) {
  const menu = toggle.parentElement;
  const panels = [...header.querySelectorAll('.masthead-group, .masthead-account')];
  const closePanels = () => panels.forEach((panel) => { panel.open = false; });
  toggle.addEventListener('click', closePanels);
  header.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const panel = panels.find((item) => item.open);
    if (panel) {
      panel.open = false;
      panel.querySelector('summary').focus();
    } else if (menu.open) {
      toggle.focus();
      menu.open = false;
    }
  });
  document.addEventListener('click', (event) => {
    if (!header.contains(event.target)) {
      closePanels();
      menu.open = false;
    }
  });
  header.addEventListener('focusout', (event) => {
    if (!event.relatedTarget) return;
    const panel = event.target.closest('.masthead-group, .masthead-account');
    if (panel && !panel.contains(event.relatedTarget)) panel.open = false;
    if (!header.contains(event.relatedTarget)) menu.open = false;
  });
  const mobile = matchMedia('(max-width: 72rem)');
  mobile.addEventListener('change', () => {
    menu.open = mobile.matches && nav.contains(document.activeElement);
  });
}

// 머리 막대는 화면 폭 · 언어 · 글자 크기에 따라 높이가 달라진다. 실제 높이를 재어 두어야 바로가기로 옮긴 제목이 막대에 가리지 않는다
if (header && 'ResizeObserver' in window) {
  const inner = header.querySelector('.masthead-inner');
  const menu = header.querySelector('.masthead-menu');
  new ResizeObserver(() => {
    // 펼친 메뉴의 높이는 넣지 않는다. 닫힌 막대가 가리는 만큼만 띄운다
    if (menu?.open) return;
    document.documentElement.style.setProperty('--header-h', `${Math.ceil(inner.getBoundingClientRect().bottom - header.getBoundingClientRect().top)}px`);
  }).observe(inner);
}

// 좁은 화면에서 안내 표를 줄마다 세로 묶음으로 읽을 수 있게 칸마다 머리글 이름을 옮겨 적는다(tools.css 의 .guide-table)
for (const table of document.querySelectorAll('.guide-table')) {
  const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
  for (const row of table.tBodies[0]?.rows ?? []) {
    [...row.cells].forEach((cell, index) => { cell.dataset.label = heads[index] ?? ''; });
  }
}

const motion = document.getElementById('motion-toggle');
if (motion) {
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  let off = read(KEYS.motion, null) === 'off' || preference.matches;
  const apply = () => {
    document.documentElement.dataset.motion = off ? 'off' : 'on';
    motion.setAttribute('aria-pressed', String(off));
    motion.textContent = off ? t('화면 효과 꺼짐') : t('화면 효과 끄기');
    motion.disabled = preference.matches;
    if (preference.matches) motion.textContent = t('화면 효과 줄임 적용 중');
  };
  motion.hidden = false;
  motion.addEventListener('click', () => {
    off = !off;
    write(KEYS.motion, off ? 'off' : 'on');
    apply();
  });
  preference.addEventListener('change', () => {
    off = preference.matches || read(KEYS.motion, null) === 'off';
    apply();
  });
  apply();
}

// 언어 전환. 링크는 같은 주소에 ?lang= 을 붙인 것이고 서버가 고른 언어를 적은 뒤 같은 주소로 돌려보낸다.
// 보던 자리(검색어 · 해시)를 잃지 않게 지금 주소에 lang 만 얹어 보낸다
const switchTo = (link) => {
  const next = new URL(location.href);
  next.searchParams.set('lang', link.hreflang);
  return next.pathname + next.search + next.hash;
};
// 화면을 새로 받으면 적던 글(data-unsaved 를 단 입력란)이 사라진다. 적던 글이 있을 때만 먼저 묻는다. 적던 글을 대신 저장하거나 보내지는 않는다
const unsaved = () => [...document.querySelectorAll('[data-unsaved]')].some((field) => field.value !== field.defaultValue);
const askSwitch = (link) => {
  const dialog = Object.assign(document.createElement('dialog'), { className: 'kms-dialog' });
  const title = Object.assign(document.createElement('h2'), { className: 'kms-dialog__title', id: 'lang-guard-title', textContent: link.hreflang === 'en' ? t('영어로 전환할까요?') : t('한국어로 전환할까요?') });
  const note = Object.assign(document.createElement('p'), { className: 'kms-dialog__desc', textContent: t('언어를 바꾸면 이 화면에 입력한 내용이 사라집니다.') });
  const stay = Object.assign(document.createElement('button'), { type: 'button', className: 'kms-btn', textContent: t('계속 작성') });
  const go = Object.assign(document.createElement('button'), { type: 'button', className: 'kms-btn kms-btn--secondary', textContent: t('입력을 지우고 전환') });
  const actions = Object.assign(document.createElement('div'), { className: 'kms-dialog__actions' });
  actions.append(stay, go);
  dialog.append(title, note, actions);
  dialog.setAttribute('aria-labelledby', title.id);
  stay.addEventListener('click', () => dialog.close());
  go.addEventListener('click', () => {
    // 이미 물었으므로 화면이 떠나기 전에 한 번 더 묻지 않게 알린다(report.js)
    document.documentElement.dataset.leaving = 'lang';
    location.assign(switchTo(link));
  });
  // 닫으면(Esc 포함) 창을 치우고 누른 전환 링크로 초점을 돌려보낸다
  dialog.addEventListener('close', () => {
    dialog.remove();
    link.focus();
  });
  document.body.append(dialog);
  dialog.showModal();
  stay.focus();
};
for (const link of document.querySelectorAll('.lang-switch a')) {
  link.addEventListener('click', (event) => {
    if (link.hasAttribute('aria-current')) return;
    if (unsaved()) {
      event.preventDefault();
      askSwitch(link);
      return;
    }
    link.href = switchTo(link);
  });
}

// 화면 색. 시스템 설정 → 밝게 → 어둡게 순서로 돈다. 고른 값은 theme.js 가 첫 화면을 그리기 전에 읽는다
const theme = document.getElementById('theme-toggle');
if (theme) {
  const ORDER = [null, 'light', 'dark'];
  const WORDS = { light: t('밝게'), dark: t('어둡게') };
  const saved = read(KEYS.theme, null);
  let choice = saved in WORDS ? saved : null;
  const system = matchMedia('(prefers-color-scheme: dark)');
  // 인쇄는 고른 값과 상관없이 밝은 색으로 한다
  const print = matchMedia('print');
  const apply = () => {
    document.documentElement.dataset.mode = print.matches ? 'light' : choice ?? (system.matches ? 'dark' : 'light');
    theme.textContent = t('테마 · {0}', { 0: WORDS[choice] ?? t('시스템 설정 따르기') });
  };
  theme.hidden = false;
  system.addEventListener('change', apply);
  print.addEventListener('change', apply);
  theme.addEventListener('click', () => {
    choice = ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length];
    if (choice) write(KEYS.theme, choice);
    else remove(KEYS.theme);
    apply();
  });
  apply();
}

// 좁은 화면에서는 화면 색과 움직임 설정을 메뉴 안에서도 바꾼다. 꼬리의 버튼을 대신 누르고 그 글을 그대로 비춘다
for (const proxy of document.querySelectorAll('[data-proxy]')) {
  const target = document.getElementById(proxy.dataset.proxy);
  if (!target || target.hidden) continue;
  const mirror = () => {
    proxy.textContent = target.textContent;
    proxy.disabled = target.disabled;
    if (target.hasAttribute('aria-pressed')) proxy.setAttribute('aria-pressed', target.getAttribute('aria-pressed'));
  };
  proxy.hidden = false;
  proxy.addEventListener('click', () => {
    target.click();
    mirror();
  });
  new MutationObserver(mirror).observe(target, { childList: true, attributes: true });
  mirror();
}

// 포커스 표시. 켠 뒤 Tab 이나 Shift+Tab 으로 옮긴 자리 한 곳에만 선을 더 그린다. 처음 열면 꺼져 있고 새로 받으면 다시 꺼진다.
// 초점은 브라우저가 옮기고 여기서는 옮긴 뒤의 자리만 표시한다. 누르거나 스크립트가 초점을 옮긴 것으로는 그리지 않는다
const traces = [...document.querySelectorAll('[data-trace]')];
if (traces.length) {
  let on = false;
  let armed = false;
  let marked = null;
  const knot = Object.assign(document.createElement('span'), { className: 'trace-knot', hidden: true });
  knot.setAttribute('aria-hidden', 'true');
  document.body.append(knot);
  const place = () => {
    // 입력란과 좁은 화면에서는 꽃매듭을 그리지 않는다
    if (!marked || marked.matches('input, textarea, select') || innerWidth <= 380) {
      knot.hidden = true;
      return;
    }
    const box = marked.getBoundingClientRect();
    knot.style.left = `${box.right + scrollX}px`;
    knot.style.top = `${box.top + scrollY}px`;
    knot.hidden = false;
  };
  const clear = () => {
    marked?.removeAttribute('data-traced');
    marked = null;
    knot.hidden = true;
  };
  const paint = () => {
    for (const button of traces) {
      button.setAttribute('aria-pressed', String(on));
      button.querySelector('[data-trace-word]').textContent = on ? t('켜짐') : t('꺼짐');
    }
    document.dispatchEvent(new CustomEvent('trace-change', { detail: { on } }));
  };
  for (const button of traces) {
    button.hidden = false;
    button.addEventListener('click', () => {
      on = !on;
      armed = false;
      clear();
      paint();
    });
  }
  document.addEventListener('keydown', (event) => {
    if (!on || event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
    armed = true;
    // 초점이 옮겨 가지 않았으면 예약을 푼다
    setTimeout(() => { armed = false; }, 0);
  });
  document.addEventListener('focusin', (event) => {
    if (!on || !armed) return;
    armed = false;
    clear();
    marked = event.target;
    marked.setAttribute('data-traced', '');
    place();
  });
  const drop = () => {
    armed = false;
    clear();
  };
  document.addEventListener('pointerdown', drop);
  addEventListener('blur', drop);
  addEventListener('resize', place);
  addEventListener('scroll', place, { passive: true });
  paint();
}

// 마지막으로 쓴 입력 방식. 스크립트가 초점을 옮긴 제목의 선은 키보드로 쓰는 중일 때만 그린다(site.css)
document.addEventListener('keydown', (event) => {
  if (!event.altKey && !event.ctrlKey && !event.metaKey) document.documentElement.dataset.input = 'keyboard';
}, true);
document.addEventListener('pointerdown', () => { document.documentElement.dataset.input = 'pointer'; }, true);
