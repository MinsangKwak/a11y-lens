'use strict';
// 화면 언어. 주소가 언어를 정한다 — 처음 보이는 언어의 화면은 /…, 다른 언어는 /<언어>/… 이고 빌드가 html 의 lang 에 적어 둔다.
// 문구는 한국어 원문을 열쇠로 쓴다. 한국어 화면에서는 사전을 받지 않고 원문을 그대로 쓴다.
// 화면 밖(node 의 시험)에서는 document 가 없으므로 한국어로 돈다

export const lang = typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en' : 'ko';

// 스크립트가 쓰는 문구의 사전. 정적인 화면 글은 빌드가 옮기므로 여기에는 스크립트 문구만 있다
// 주소를 값으로 넘긴다. 글자 그대로 적으면 Worker 를 묶는 도구가 화면 전용 파일인 사전을 찾다가 멈춘다(Worker 는 늘 한국어로 돈다)
const words = lang === 'en' ? (await import(`/locales/${lang}.js`)).default : {};

// 사전을 받아 문구를 옮기는 함수를 만든다. 원문의 {이름} 자리에는 values 의 값을 넣는다. 사전에 없으면 원문을 쓴다.
// 바깥 값을 쓰지 않는다 — portable 이 이 함수의 소스를 다른 문서로 보낸다
const translator = (found) => (text, values) => {
  const out = found[text] ?? text;
  return values ? out.replace(/\{(\w+)\}/g, (whole, name) => (name in values ? String(values[name]) : whole)) : out;
};
export const t = translator(words);

// 다른 문서에서 소스만으로 되살려 도는 함수(검사 프레임의 목록 읽기, 북마크)에 t 를 묶은 소스를 만든다.
// 그 문서는 이 모듈을 부를 수 없으므로 함수가 쓰는 문구만 골라 함께 싣는다
const literal = (text) => text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n');
export const portable = (fn) => {
  const source = fn.toString();
  const used = Object.fromEntries(Object.entries(words).filter(([text]) => source.includes(literal(text))));
  return `((t) => (${source}))((${translator})(${JSON.stringify(used)}))`;
};

// 안쪽 화면의 주소를 지금 언어의 것으로 바꾼다. 서버 길(/api/)과 파일 주소에는 쓰지 않는다
// 이 화면의 주소가 /<언어>/ 로 시작하면 같은 언어의 다른 화면도 그 아래에 있다
const home = typeof location !== 'undefined' && location.pathname.startsWith(`/${lang}/`) ? `/${lang}` : '';
export const localPath = (path) => home + path;

// 날짜와 숫자를 적는 방식
export const locale = lang === 'en' ? 'en-US' : 'ko-KR';
