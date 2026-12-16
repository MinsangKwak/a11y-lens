'use strict';
// 첫 화면의 명암비 잣대. 계산은 core 의 contrastRatio 가 한다 — 소개 페이지가 따로 계산하면 잣대가 두 벌이 된다
// 스크립트가 막혀도 기본값(#767676 · 4.54 : 1)이 HTML 에 적혀 있어 내용은 그대로 읽힌다
import { contrastRatio } from '/engine/suggest.js';
import { AA } from '/engine/thresholds.js';
import { $ } from '/lib/dom.js';
import { shownRatio } from '/lib/contrast-tool.js';
import { recentWork, currentWork, appendWorkRows } from '/lib/work.js';
import { KEYS, SESSION_KEYS, storageKey, writeSession } from '/lib/store.js';
import { t } from '/lib/i18n.js';

const slider = $('ruler-gray');

const badge = (node, ok, label) => {
  node.dataset.verdict = ok ? 'pass' : 'fail';
  node.textContent = `${label} ${ok ? t('통과') : t('미달')}`;
};

const update = () => {
  const v = Number(slider.value);
  const hex = '#' + v.toString(16).padStart(2, '0').repeat(3).toUpperCase();
  const ratio = contrastRatio(hex, '#ffffff');
  $('ruler-sample').style.color = hex;
  $('ruler-ratio').textContent = `${shownRatio(ratio, [AA.minNormal, AA.minLarge])} : 1`;
  $('ruler-hex').textContent = hex;
  badge($('ruler-normal'), ratio >= AA.minNormal, t('본문'));
  badge($('ruler-large'), ratio >= AA.minLarge, t('큰 글씨'));
  slider.setAttribute('aria-valuetext', `${hex}, ${$('ruler-ratio').textContent}`);
};

slider.addEventListener('input', update);
if (slider.value !== slider.defaultValue) update();

const showRecent = () => {
  const records = recentWork().slice(0, 2);
  const active = currentWork();
  appendWorkRows($('recent-work'), records, active?.id ?? null);
  $('recent-section').hidden = !records.length;
  // 같은 탭에 마지막 결과가 남아 있으면 첫 버튼이 그 결과를 잇는다. 없으면 예제를 검사까지 돌려 결과를 연다
  $('resume-work').href = active ? '/try/?resume=1' : '/try/?kind=sample&view=result';
  $('resume-work').textContent = active ? t('결과 이어보기') : t('예제 결과 보기');
};
$('quick-start').addEventListener('submit', (event) => {
  event.preventDefault();
  const url = document.getElementById('quick-url')?.value.trim();
  if (url) {
    // 입력한 주소가 사이트 요청 기록에 남지 않도록 해시로 다음 화면에 전달한다.
    const input = new URLSearchParams({ url });
    const intent = crypto.randomUUID();
    if (writeSession(SESSION_KEYS.urlStart, intent)) input.set('start', intent);
    location.assign('/try/?kind=url#' + input);
  } else {
    const kind = document.getElementById('quick-kind')?.value;
    location.assign(kind ? `/try/?kind=${kind}` : '/try/');
  }
});
window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === storageKey(KEYS.recent)) showRecent();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    update();
    showRecent();
  }
});
showRecent();

