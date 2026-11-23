'use strict';
// 첫 화면의 명암비 잣대. 계산은 core 의 contrastRatio 가 한다 — 소개 페이지가 따로 계산하면 잣대가 두 벌이 된다
// 스크립트가 막혀도 기본값(#767676 · 4.54 : 1)이 HTML 에 적혀 있어 내용은 그대로 읽힌다
import { contrastRatio, AA } from '/engine/index.js';
import { $ } from '/lib/dom.js';
import { shownRatio } from '/lib/contrast-tool.js';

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
