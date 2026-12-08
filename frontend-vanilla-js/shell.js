'use strict';
import { read, write, remove, KEYS } from '/lib/store.js';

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
  const mobile = matchMedia('(max-width: 64rem)');
  mobile.addEventListener('change', () => {
    menu.open = mobile.matches && nav.contains(document.activeElement);
  });
}

const motion = document.getElementById('motion-toggle');
if (motion) {
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  let off = read(KEYS.motion, null) === 'off' || preference.matches;
  const apply = () => {
    document.documentElement.dataset.motion = off ? 'off' : 'on';
    motion.setAttribute('aria-pressed', String(off));
    motion.textContent = off ? '움직임 꺼짐' : '움직임 끄기';
    motion.disabled = preference.matches;
    if (preference.matches) motion.textContent = '움직임 줄임 적용 중';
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

// 화면 색. 시스템 설정 → 밝게 → 어둡게 순서로 돈다. 고른 값은 theme.js 가 첫 화면을 그리기 전에 읽는다
const theme = document.getElementById('theme-toggle');
if (theme) {
  const ORDER = [null, 'light', 'dark'];
  const WORDS = { light: '밝게', dark: '어둡게' };
  const saved = read(KEYS.theme, null);
  let choice = saved in WORDS ? saved : null;
  const system = matchMedia('(prefers-color-scheme: dark)');
  // 인쇄는 고른 값과 상관없이 밝은 색으로 한다
  const print = matchMedia('print');
  const apply = () => {
    document.documentElement.dataset.mode = print.matches ? 'light' : choice ?? (system.matches ? 'dark' : 'light');
    theme.textContent = `화면 색: ${WORDS[choice] ?? '시스템 설정'}`;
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
