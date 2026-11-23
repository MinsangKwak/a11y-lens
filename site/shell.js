'use strict';
import { read, write, KEYS } from '/lib/store.js';

const header = document.getElementById('site-header');
const toggle = document.getElementById('menu-toggle');
const nav = document.getElementById('site-nav');
if (header && toggle && nav) {
  header.classList.add('menu-ready');
  toggle.hidden = false;
  const setOpen = (open) => {
    header.dataset.menuOpen = String(open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? '메뉴 닫기' : '메뉴';
    if (open) header.querySelector('details')?.removeAttribute('open');
  };
  toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
  header.addEventListener('keydown', (event) => {
    const usage = header.querySelector('details[open]');
    if (event.key === 'Escape' && usage) {
      usage.open = false;
      usage.querySelector('summary').focus();
      return;
    }
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      toggle.focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (!header.contains(event.target)) {
      setOpen(false);
      header.querySelector('details')?.removeAttribute('open');
    }
  });
  // 화면을 줄였을 때 메뉴 안의 초점이 감춰지지 않게 열린 상태로 전환한다.
  const mobile = matchMedia('(max-width: 68rem)');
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
