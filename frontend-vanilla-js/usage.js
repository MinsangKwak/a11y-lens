'use strict';
// 메뉴 아래의 사용량 표시. 서버를 부를 수 있는 페이지에서는 새로 받아 오고, 나머지 페이지에서는 마지막으로 확인한 값을 보여 준다.
// 파일을 고르는 페이지들이 서버와 통신하지 않는다는 약속(connect-src 'none')을 이 표시 때문에 풀지 않으려는 것이다
import { el } from '/lib/dom.js';
import { read, KEYS } from '/lib/store.js';
import { ratio, todayKst, usageView } from '/lib/remote.js';
import { t, localPath } from '/lib/i18n.js';

const body = document.getElementById('usage-body');
const panel = body.closest('details');
let currentPageUsage = false;

// 막대는 글자를 거드는 장식이다. 값은 항상 글자로 읽힌다
const meter = (label, value, max) => {
  const row = el('div', 'meter');
  const line = el('p', '', `${label} `);
  line.append(el('strong', '', `${value} / ${max}`));
  const bar = el('span', 'bar');
  bar.setAttribute('aria-hidden', 'true');
  const fill = el('span', value >= max ? 'full' : '');
  fill.style.width = `${Math.round(ratio(value, max) * 100)}%`;
  bar.append(fill);
  row.append(line, bar);
  return row;
};

const link = (href, text) => {
  const a = el('a', '', text);
  a.href = href;
  return a;
};

const render = () => {
  if (!body) return;
  const view = usageView(read(KEYS.account, null), todayKst());
  body.replaceChildren();
  if (!view.signedIn) {
    body.append(el('p', 'dim', t('로그인하면 사이트 주소를 넣어 검사할 수 있습니다.')));
    const links = el('p', 'links');
    links.append(link(localPath('/account/'), t('로그인')), link(localPath('/pricing/'), t('요금제')));
    body.append(links);
    return;
  }
  body.append(meter(t('오늘 주소 검사'), view.used, view.daily), meter(t('보관 기록'), view.stored, view.storedLimit));
  if (view.bonus > 0) body.append(el('p', 'dim', t('추가 검사권 {bonus}회', { bonus: view.bonus })));
  if (view.left === 0) body.append(el('p', 'dim', t('오늘 횟수를 모두 썼습니다. 한국 시간 자정에 다시 채워집니다.')));
  const links = el('p', 'links');
  links.append(link(localPath('/pricing/'), t('한도 늘리기')), link(localPath('/account/'), t('내 기록')));
  body.append(links);
};

document.addEventListener('a11y-lens:usage', () => {
  currentPageUsage = true;
  render();
});

const showUsage = () => {
  if (!panel.open) return;
  render();
  if (!currentPageUsage && document.querySelector('meta[name="a11y-lens-api"]')) {
    import('/lib/api.js').then((api) => api.fetchMe()).catch(() => {});
  }
};
panel.addEventListener('toggle', showUsage);
if (panel.open) showUsage();
else if (read(KEYS.account, null)?.signedIn) render();
