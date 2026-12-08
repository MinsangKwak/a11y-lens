'use strict';
// :hover 규칙을 마우스처럼 올려 둘 수 있는 기기에서만 쓰게 감싼다.
// 터치 화면은 누른 뒤에도 :hover 가 남아, 눌렀던 버튼이나 줄이 계속 강조된 채로 보인다.
// 스타일을 쓰는 사람이 규칙마다 @media 를 적지 않아도 되도록 빌드가 한 번에 감싼다. 키트(kit/)의 규칙도 같이 감싼다

export const HOVER_MEDIA = '@media (hover: hover) and (pointer: fine)';

// 괄호 안의 쉼표는 두고 맨 바깥 쉼표에서만 선택자를 나눈다 — :is(a, b) 를 쪼개지 않는다
const splitSelectors = (list) => {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < list.length; at += 1) {
    if (list[at] === '(') depth += 1;
    else if (list[at] === ')') depth -= 1;
    else if (list[at] === ',' && depth === 0) {
      parts.push(list.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(list.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean);
};

// 여는 중괄호의 짝을 찾는다. 따옴표 안의 중괄호는 세지 않는다
const closing = (css, open) => {
  let depth = 0;
  let quote = '';
  for (let at = open; at < css.length; at += 1) {
    const char = css[at];
    if (quote) {
      if (char === '\\') at += 1;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return css.length - 1;
};

// 안에 규칙을 다시 품는 묶음. 이 안으로 들어가서 같은 일을 한다
const GROUPS = /^@(media|supports|layer|container|scope|starting-style)\b/;

// 주석을 뺀 스타일을 받는다. inHover 는 이미 올려 둘 수 있는 기기로 좁힌 묶음 안인지를 뜻한다
export const hoverOnly = (css, inHover = false) => {
  let out = '';
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf('{', at);
    const stop = css.indexOf(';', at);
    // 중괄호가 없는 문장(@import · @charset)은 그대로 둔다
    if (open === -1 || (stop !== -1 && stop < open)) {
      const end = open === -1 && stop === -1 ? css.length : (stop === -1 ? css.length : stop + 1);
      out += css.slice(at, end);
      at = end;
      continue;
    }
    const close = closing(css, open);
    const head = css.slice(at, open);
    const prelude = head.trim();
    const lead = head.slice(0, head.length - head.trimStart().length);
    const body = css.slice(open + 1, close);
    if (prelude.startsWith('@')) {
      const inner = GROUPS.test(prelude) ? hoverOnly(body, inHover || /\(\s*hover\s*:\s*hover\s*\)/.test(prelude)) : body;
      out += `${head}{${inner}}`;
    } else {
      const selectors = splitSelectors(prelude);
      const hovering = inHover ? [] : selectors.filter((selector) => selector.includes(':hover'));
      const resting = selectors.filter((selector) => !hovering.includes(selector));
      if (hovering.length === 0) out += `${head}{${body}}`;
      else {
        // 올려 두지 않아도 걸리는 선택자가 섞여 있으면 그쪽은 바깥에 남긴다
        if (resting.length > 0) out += `${lead}${resting.join(', ')} {${body}}`;
        out += `${resting.length > 0 ? '\n' : lead}${HOVER_MEDIA} {\n${hovering.join(', ')} {${body}}\n}`;
      }
    }
    at = close + 1;
  }
  return out;
};
