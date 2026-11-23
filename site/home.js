'use strict';
// 첫 화면의 명암비 잣대. 계산은 core 의 contrastRatio 가 한다 — 소개 페이지가 따로 계산하면 잣대가 두 벌이 된다
// 스크립트가 막혀도 기본값(#767676 · 4.54 : 1)이 HTML 에 적혀 있어 내용은 그대로 읽힌다
import { contrastRatio, AA } from '/engine/index.js';
import { $ } from '/lib/dom.js';
import { shownRatio } from '/lib/contrast-tool.js';
import { recentWork, currentWork, appendWorkRows } from '/lib/work.js';

const slider = $('ruler-gray');

const badge = (node, ok, label) => {
  node.className = `badge ${ok ? 'pass' : 'fail'}`;
  node.textContent = `${label} ${ok ? '통과' : '미달'}`;
};

const update = () => {
  const v = Number(slider.value);
  const hex = '#' + v.toString(16).padStart(2, '0').repeat(3).toUpperCase();
  const ratio = contrastRatio(hex, '#ffffff');
  $('ruler-sample').style.color = hex;
  $('ruler-ratio').textContent = `${shownRatio(ratio, [AA.minNormal, AA.minLarge])} : 1`;
  $('ruler-hex').textContent = hex;
  badge($('ruler-normal'), ratio >= AA.minNormal, '본문');
  badge($('ruler-large'), ratio >= AA.minLarge, '큰 글씨');
  slider.setAttribute('aria-valuetext', `${hex}, ${$('ruler-ratio').textContent}`);
};

slider.addEventListener('input', update);
update();

const showRecent = () => {
  const records = recentWork().slice(0, 2);
  appendWorkRows($('recent-work'), records);
  $('recent-work').hidden = !records.length;
  $('recent-empty').hidden = records.length > 0;
  $('recent-note').hidden = !records.length;
  const active = currentWork();
  $('resume-work').href = active ? '/try/?resume=1' : '/try/?kind=sample';
  $('resume-work').textContent = active ? '결과 이어보기' : '예제로 둘러보기';
};
$('quick-start').addEventListener('submit', (event) => {
  event.preventDefault();
  const url = document.getElementById('quick-url')?.value.trim();
  if (url) {
    // 입력한 주소가 사이트 요청 기록에 남지 않도록 해시로 다음 화면에 전달한다.
    location.assign(`/try/?kind=url#url=${encodeURIComponent(url)}`);
  } else {
    const kind = document.getElementById('quick-kind')?.value;
    location.assign(kind ? `/try/?kind=${kind}` : '/try/');
  }
});
window.addEventListener('storage', showRecent);
window.addEventListener('pageshow', showRecent);
showRecent();

