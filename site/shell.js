'use strict';
import { read, write, KEYS } from '/lib/store.js';

const header = document.getElementById('site-header');
const toggle = document.getElementById('menu-toggle');
const nav = document.getElementById('site-nav');
if (header && toggle && nav) {
  const panels = [...header.querySelectorAll('details')];
  const closePanels = () => panels.forEach((panel) => { panel.open = false; });
  const setOpen = (open) => {
    header.dataset.menuOpen = String(open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? '메뉴 닫기' : '메뉴';
  };
  header.classList.add('menu-ready');
  toggle.hidden = false;
  toggle.addEventListener('click', () => {
    closePanels();
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });
  header.querySelector('.masthead-account')?.addEventListener('toggle', (event) => {
    if (event.currentTarget.open) setOpen(false);
  });
  header.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const panel = header.querySelector('details[open]');
    if (panel) {
      panel.open = false;
      panel.querySelector('summary').focus();
    } else if (toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      toggle.focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (!header.contains(event.target)) {
      closePanels();
      setOpen(false);
    }
  });
  header.addEventListener('focusout', (event) => {
    if (!event.relatedTarget) return;
    const panel = event.target.closest('details[open]');
    if (panel && !panel.contains(event.relatedTarget)) panel.open = false;
    if (!header.contains(event.relatedTarget)) setOpen(false);
  });
  const mobile = matchMedia('(max-width: 64rem)');
  mobile.addEventListener('change', () => setOpen(mobile.matches && nav.contains(document.activeElement)));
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
