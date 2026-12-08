'use strict';
// 고른 화면 색을 첫 화면을 그리기 전에 적용한다. 고른 값이 없으면 시스템 설정을 따른다.
// 키트의 색 토큰은 html 의 data-mode(light · dark)로 바뀌므로 시스템 설정도 여기서 읽어 같은 속성에 적는다
// 모듈이 아닌 스크립트로 머리에서 바로 돌려 밝은 화면이 잠깐 비치지 않게 한다. 이름은 lib/store.js 의 KEYS.theme 과 같다
(() => {
  let choice = null;
  try {
    choice = JSON.parse(localStorage.getItem('a11y-lens:theme.v1'));
  } catch {
    // 저장 공간이 막힌 환경에서는 시스템 설정을 따른다
  }
  // 영어를 고른 브라우저가 한국어 주소로 들어오면 같은 화면의 영어 주소로 옮긴다. 이름은 lib/store.js 의 KEYS.lang 과 같다.
  // 고른 적이 없으면 주소의 언어를 그대로 둔다. 브라우저 언어로 넘겨짚지 않는다
  try {
    if (document.documentElement.lang === 'ko' && JSON.parse(localStorage.getItem('a11y-lens:lang.v1')) === 'en') {
      location.replace('/en' + location.pathname + location.search + location.hash);
      return;
    }
  } catch {
    // 저장 공간이 막힌 환경에서는 주소의 언어를 따른다
  }
  const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.mode = choice === 'light' || choice === 'dark' ? choice : system;
})();
