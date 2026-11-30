'use strict';
// 고른 화면 색을 첫 화면을 그리기 전에 적용한다. 고른 값이 없으면 시스템 설정을 따른다(site.css)
// 모듈이 아닌 스크립트로 머리에서 바로 돌려 밝은 화면이 잠깐 비치지 않게 한다. 이름은 lib/store.js 의 KEYS.theme 과 같다
(() => {
  try {
    const choice = JSON.parse(localStorage.getItem('a11y-lens:theme.v1'));
    if (choice === 'light' || choice === 'dark') document.documentElement.dataset.theme = choice;
  } catch {
    // 저장 공간이 막힌 환경에서는 시스템 설정을 따른다
  }
})();
