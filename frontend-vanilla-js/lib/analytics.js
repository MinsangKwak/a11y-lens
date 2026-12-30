'use strict';
// 방문 분석(Google Analytics 4). 빌드가 측정 ID를 meta 로 넣은 화면에서만 돈다.
// 동의하기 전에는 구글 스크립트를 부르지 않는다. 동의는 이 브라우저에만 적어 두고 푸터에서 언제든 바꾼다.
// 주소의 물음표 · 샵 뒤는 보내지 않는다 — 공유 링크의 값이나 검사에 넣은 주소가 섞여 나가지 않게 한다
import { read, write, KEYS } from '/lib/store.js';
import { t } from '/lib/i18n.js';

const id = document.querySelector('meta[name="a11y-lens-ga"]')?.content ?? '';
const toggle = document.getElementById('analytics-toggle');
const saved = () => read(KEYS.analytics, null)?.choice ?? null;
let loaded = false;

// 같은 사이트 안에서 온 길은 경로까지, 밖에서 온 길은 호스트까지만 알린다
const cameFrom = () => {
  try {
    const from = new URL(document.referrer);
    return from.origin === location.origin ? from.origin + from.pathname : from.origin + '/';
  } catch { return ''; }
};

const load = () => {
  window[`ga-disable-${id}`] = false;
  if (loaded) return;
  loaded = true;
  window.dataLayer = window.dataLayer || [];
  // gtag.js 는 배열이 아니라 arguments 객체가 쌓이기를 기다린다
  window.gtag = function gtag() { window.dataLayer.push(arguments); };
  window.gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' });
  window.gtag('js', new Date());
  window.gtag('config', id, {
    page_location: location.origin + location.pathname,
    page_referrer: cameFrom(),
    // 쿠키를 이 호스트에만 둔다. 같은 도메인의 다른 사이트와 섞이지 않는다
    cookie_domain: location.hostname,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.append(script);
};

// 동의를 거두면 더 보내지 않게 막고 분석 쿠키를 지운다
const stop = () => {
  window[`ga-disable-${id}`] = true;
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0].trim();
    if (name === '_ga' || name.startsWith('_ga_')) document.cookie = `${name}=; Max-Age=0; path=/; domain=${location.hostname}`;
  }
};

const element = (tag, props, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

let banner = null;
// 알림이 본문 끝을 덮지 않게 그 높이만큼 아래를 비우고, 초점을 받은 입력란과 단추가 알림 뒤에 가리지 않게 화면이 멈추는 자리도 올린다(WCAG 2.4.11)
const fit = () => {
  const height = banner ? `${banner.offsetHeight}px` : '';
  document.body.style.paddingBottom = height;
  document.documentElement.style.scrollPaddingBottom = height;
};
const close = (focus) => {
  if (!banner) return;
  const inside = banner.contains(document.activeElement);
  banner.remove();
  banner = null;
  fit();
  if (inside) focus?.focus({ preventScroll: focus !== toggle });
};
const choose = (choice, focus) => {
  write(KEYS.analytics, { choice, at: new Date().toISOString().slice(0, 10) });
  if (choice === 'granted') load(); else stop();
  close(focus);
};

// 본문 배치를 건드리지 않게 화면 아래에 알림으로 띄운다. 처음에는 초점을 빼앗지 않는다. 푸터에서 다시 열 때는 창의 제목으로 초점을 옮긴다
const open = (asked) => {
  if (banner) { banner.querySelector('h2').focus(); return; }
  const main = document.getElementById('main') ?? document.querySelector('main');
  if (main && !main.hasAttribute('tabindex')) main.tabIndex = -1;
  const back = asked ? toggle : main;
  const now = saved();
  const title = element('h2', { id: 'analytics-title', tabIndex: -1 }, t('방문 분석에 동의하시겠어요?'));
  const state = now ? element('p', { className: 'analytics-state' }, now === 'granted' ? t('지금은 동의한 상태입니다.') : t('지금은 동의하지 않은 상태입니다.')) : '';
  // 목적, 동의하면 보내는 것, 보내지 않는 것을 문단으로 나눠 적는다
  const copy = element('div', { className: 'analytics-copy' },
    element('p', {}, t('페이지 이용 현황을 파악하기 위해 Google Analytics를 사용합니다.')),
    element('p', {}, element('strong', {}, t('동의하면')), ' ', t('페이지 경로와 브라우저 정보가 Google로 전송되고 분석용 쿠키가 저장됩니다.')),
    element('p', {}, t('검사 파일과 입력한 주소, 검사 결과는 전송하지 않습니다. 동의하지 않아도 모든 기능을 사용할 수 있습니다.')),
    element('p', {}, element('a', { href: '/privacy/#analytics' }, t('방문 분석 안내 보기'))));
  const no = element('button', { type: 'button', className: 'kms-btn kms-btn--secondary' }, t('동의하지 않기'));
  const yes = element('button', { type: 'button', className: 'kms-btn kms-btn--secondary' }, t('동의하기'));
  no.addEventListener('click', () => choose('denied', back));
  yes.addEventListener('click', () => choose('granted', back));
  banner = element('section', { id: 'analytics-consent', className: 'analytics-consent' },
    element('div', { className: 'analytics-consent-inner kms-panel' },
      element('div', { className: 'analytics-consent-copy' }, title, state, copy),
      element('div', { className: 'analytics-consent-actions' }, no, yes)));
  banner.setAttribute('aria-labelledby', 'analytics-title');
  banner.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && asked) close(toggle);
  });
  // 건너뛰기 링크 바로 뒤에 두어 키보드와 스크린리더로 먼저 닿게 한다
  const skip = document.querySelector('.kms-skip');
  if (skip) skip.after(banner); else document.body.prepend(banner);
  fit();
  if (asked) title.focus();
};

if (/^G-[A-Z0-9]+$/.test(id)) {
  if (toggle) {
    toggle.hidden = false;
    toggle.addEventListener('click', () => open(true));
  }
  addEventListener('resize', fit);
  const choice = saved();
  if (choice === 'granted') load();
  // 브라우저가 추적 거부 신호(GPC)를 보내면 묻지 않고 부르지도 않는다. 푸터에서 직접 켤 수는 있다
  else if (choice === null && navigator.globalPrivacyControl !== true) open(false);
}
