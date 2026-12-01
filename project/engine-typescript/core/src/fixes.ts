'use strict';
// fixes.ts — 규칙 위반 한 건에 수정 전후 코드 예시를 붙인다. 명암비 쪽 suggest.ts 와 같은 역할이다.
// 예시는 판정이 아니다. 속성을 어디에 넣는지 보여 줄 뿐이고, 넣을 문구는 사람이 정한다.
// 증거 조각(Issue.html)의 첫 여는 태그만 고친다. 조각이 잘렸거나 태그로 시작하지 않으면 설명만 돌려준다.

export interface FixExample {
  // 무엇을 어떻게 고치는지 한두 문장
  note: string;
  // 걸린 요소의 지금 마크업. 예시를 만들지 못하면 없다
  before?: string;
  after?: string;
}

const OPEN = /^<([a-zA-Z][\w:-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*(\/?)>/;

const quote = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

// 첫 여는 태그에 속성을 넣거나 값을 바꾼다. 읽지 못한 조각은 null
const setAttr = (html: string, name: string, value: string): string | null => {
  const open = OPEN.exec(html);
  if (!open) return null;
  const [whole, tag, attrs, slash] = open;
  const own = new RegExp(`\\s+${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'<>]+))?(?=\\s|$)`, 'i');
  const kept = attrs.replace(own, '');
  return `<${tag}${kept} ${name}="${quote(value)}"${slash ? ' /' : ''}>` + html.slice(whole.length);
};

const dropAttr = (html: string, name: string): string | null => {
  const open = OPEN.exec(html);
  if (!open) return null;
  const [whole, tag, attrs, slash] = open;
  const own = new RegExp(`\\s+${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'<>]+))?(?=\\s|$)`, 'i');
  return `<${tag}${attrs.replace(own, '')}${slash ? ' /' : ''}>` + html.slice(whole.length);
};

const attrOf = (html: string, name: string): string | null => {
  const open = OPEN.exec(html);
  if (!open) return null;
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'<>]+))`, 'i').exec(open[2]);
  return found ? found[1] ?? found[2] ?? found[3] ?? '' : null;
};

// 비어 있는 요소(<button></button>)에 글자를 넣는다. 안에 다른 것이 있으면 이름 속성으로 돌린다
const fillText = (html: string, text: string, label: string): string | null => {
  const open = OPEN.exec(html);
  if (!open) return null;
  const rest = html.slice(open[0].length);
  const close = new RegExp(`^\\s*</${open[1]}\\s*>`, 'i');
  return close.test(rest) ? open[0] + text + rest.trimStart() : setAttr(html, 'aria-label', label);
};

const named = (label: string, note: string) => (html: string): FixExample => {
  const after = setAttr(html, 'aria-label', label);
  return after ? { note, before: html, after } : { note };
};

const attr = (name: string, value: string, note: string) => (html: string): FixExample => {
  const after = setAttr(html, name, value);
  return after ? { note, before: html, after } : { note };
};

const labelled = (note: string) => (html: string): FixExample => {
  const open = OPEN.exec(html);
  if (!open) return { note };
  const id = attrOf(html, 'id') || 'field-id';
  const field = attrOf(html, 'id') ? html : setAttr(html, 'id', id);
  return field ? { note, before: html, after: `<label for="${quote(id)}">항목 이름</label>\n${field}` } : { note };
};

const WRITE = '따옴표 안의 문구는 자리 표시입니다. 실제 내용은 화면을 아는 사람이 정합니다.';

const RULES: Record<string, (html: string) => FixExample> = {
  'image-alt': attr('alt', '이미지가 전하는 내용', `정보를 전하는 이미지는 alt 에 그 내용을 적고, 장식이면 alt="" 로 비워 둡니다. ${WRITE}`),
  'input-image-alt': attr('alt', '버튼이 하는 일', `이미지 버튼의 alt 에는 누르면 일어나는 일을 적습니다. ${WRITE}`),
  'area-alt': attr('alt', '영역이 가리키는 곳', `이미지맵의 영역마다 alt 로 목적지를 알립니다. ${WRITE}`),
  'object-alt': named('내장 콘텐츠의 내용', `object 에 이름을 붙이거나 안에 대체 내용을 둡니다. ${WRITE}`),
  'role-img-alt': named('그림이 전하는 내용', `role="img" 요소는 aria-label 로 이름을 줍니다. ${WRITE}`),
  'svg-img-alt': named('그림이 전하는 내용', `그림 역할의 SVG 는 aria-label 이나 안쪽 <title> 로 이름을 줍니다. ${WRITE}`),
  'button-name': (html) => {
    const note = `버튼 안에 글자를 넣습니다. 아이콘만 둘 때는 aria-label 로 이름을 줍니다. ${WRITE}`;
    const after = fillText(html, '버튼이 하는 일', '버튼이 하는 일');
    return after ? { note, before: html, after } : { note };
  },
  'link-name': (html) => {
    const note = `링크 안에 목적지를 알리는 글자를 넣습니다. 이미지뿐이면 그 이미지의 alt 나 링크의 aria-label 로 알립니다. ${WRITE}`;
    const after = fillText(html, '링크의 목적지', '링크의 목적지');
    return after ? { note, before: html, after } : { note };
  },
  'summary-name': (html) => {
    const note = `summary 안에 펼칠 내용을 알리는 글자를 넣습니다. ${WRITE}`;
    const after = fillText(html, '펼칠 내용의 제목', '펼칠 내용의 제목');
    return after ? { note, before: html, after } : { note };
  },
  'input-button-name': attr('value', '버튼이 하는 일', `입력 버튼은 value 가 이름이 됩니다. ${WRITE}`),
  label: labelled(`입력 칸의 id 와 label 의 for 를 같은 값으로 잇습니다. 보이는 이름표를 둘 수 없을 때만 aria-label 을 씁니다. ${WRITE}`),
  'select-name': labelled(`선택 상자의 id 와 label 의 for 를 같은 값으로 잇습니다. ${WRITE}`),
  'aria-command-name': named('조작 요소가 하는 일', `ARIA 조작 요소에 aria-label 이나 안쪽 글자로 이름을 줍니다. ${WRITE}`),
  'aria-input-field-name': named('입력 항목 이름', `ARIA 입력 요소에 aria-label 이나 aria-labelledby 로 이름을 줍니다. ${WRITE}`),
  'aria-toggle-field-name': named('켜고 끄는 항목 이름', `ARIA 토글 요소에 aria-label 이나 aria-labelledby 로 이름을 줍니다. ${WRITE}`),
  'aria-tab-name': named('탭 이름', `탭 안에 글자를 넣거나 aria-label 로 이름을 줍니다. ${WRITE}`),
  'aria-meter-name': named('측정값 이름', `측정값이 무엇인지 aria-label 로 알립니다. ${WRITE}`),
  'aria-progressbar-name': named('진행 중인 작업 이름', `무엇의 진행률인지 aria-label 로 알립니다. ${WRITE}`),
  'aria-tooltip-name': named('도움말 내용', `툴팁 안에 글자를 넣거나 aria-label 로 내용을 알립니다. ${WRITE}`),
  'frame-title': attr('title', '프레임 안의 내용', `iframe 의 title 에 안에 든 내용을 적습니다. ${WRITE}`),
  'html-has-lang': attr('lang', 'ko', '문서의 기본 언어를 html 의 lang 에 적습니다. 한국어 문서는 ko 입니다.'),
  'html-lang-valid': attr('lang', 'ko', 'lang 값은 언어 코드여야 합니다. 한국어 문서는 ko 입니다.'),
  'html-xml-lang-mismatch': (html) => {
    const note = 'lang 과 xml:lang 은 같은 값이어야 합니다. HTML 문서라면 xml:lang 을 지워도 됩니다.';
    const after = dropAttr(html, 'xml:lang');
    return after ? { note, before: html, after } : { note };
  },
  'valid-lang': attr('lang', 'en', '본문 일부의 언어가 다르면 그 언어의 코드를 적습니다. 예시는 영어(en)입니다.'),
  'meta-viewport': attr('content', 'width=device-width, initial-scale=1', 'user-scalable=no 와 maximum-scale 제한을 빼 사용자가 화면을 확대할 수 있게 합니다.'),
  'aria-hidden-body': (html) => {
    const note = 'body 의 aria-hidden 을 지웁니다. 레이어 뒤를 가리려면 body 가 아니라 뒤쪽 영역에 inert 를 씁니다.';
    const after = dropAttr(html, 'aria-hidden');
    return after ? { note, before: html, after } : { note };
  },
  'document-title': () => ({ note: 'head 안에 페이지를 구별하는 title 을 둡니다.', after: '<title>페이지 이름 · 사이트 이름</title>' }),
  'video-caption': () => ({ note: '동영상 안에 자막 트랙을 둡니다. 자막 파일은 따로 만들어야 합니다.', after: '<track kind="captions" src="captions.ko.vtt" srclang="ko" label="한국어" />' }),
  'meta-refresh': () => ({ note: '자동 새로고침 meta 를 지웁니다. 내용을 갱신해야 하면 사용자가 누르는 새로고침 버튼을 둡니다.' }),
  blink: () => ({ note: 'blink 요소를 일반 요소로 바꿉니다. 강조는 굵기나 색으로 하고, 움직임이 필요하면 멈출 수단을 함께 둡니다.' }),
  marquee: () => ({ note: 'marquee 요소를 일반 요소로 바꿉니다. 흐르는 글이 필요하면 일시정지 버튼을 함께 둡니다.' }),
  bypass: () => ({ note: '본문으로 건너뛰는 링크를 페이지 맨 앞에 두고, 본문을 main 요소로 감쌉니다.', after: '<a href="#main">본문으로 건너뛰기</a>\n…\n<main id="main">…</main>' }),
  list: () => ({ note: 'ul · ol 의 바로 아래에는 li 만 둡니다. 다른 요소는 li 안으로 옮깁니다.' }),
  listitem: () => ({ note: 'li 를 ul 또는 ol 로 감쌉니다.' }),
  'duplicate-id-aria': () => ({ note: '같은 id 를 한 문서에 두 번 쓰지 않습니다. 겹친 쪽의 id 와 그것을 가리키는 for · aria-labelledby 값을 함께 바꿉니다.' }),
  'nested-interactive': () => ({ note: '버튼이나 링크 안의 조작 요소를 밖으로 꺼내 나란히 둡니다.' }),
  'scrollable-region-focusable': attr('tabindex', '0', '스크롤되는 영역에 tabindex="0" 을 주고 role 과 이름도 함께 붙여 무엇의 영역인지 알립니다.'),
};

// 규칙 위반 한 건의 수정 예시. 예시를 준비하지 않은 규칙은 null 이다. 그때는 axe 의 실패 사유를 그대로 보여 준다
export function fixExample(rule: string, html: string): FixExample | null {
  if (!Object.hasOwn(RULES, rule)) return null;
  return RULES[rule](String(html ?? '').trim());
}

// 예시를 준비한 규칙의 목록. 시험이 AXE_RULES 와 대조한다
export const FIX_RULES: readonly string[] = Object.keys(RULES);
