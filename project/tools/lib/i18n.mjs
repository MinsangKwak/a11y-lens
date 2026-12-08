'use strict';
// i18n.mjs — 한국어로 쓴 화면(HTML)을 번역 사전으로 옮겨 다른 언어의 화면을 만든다. 빌드가 부른다.
// 원문을 열쇠로 쓴다(gettext 방식). 화면 파일에는 번역용 표시를 넣지 않고, 사전에 없는 문장은 원문 그대로 남기고 따로 알린다.
// 번역 단위는 한글 글자를 직접 품은 가장 안쪽 요소의 안쪽 마크업이다. 문장 안의 링크 · 강조 태그는 문장과 함께 옮긴다 — 어순이 달라도 태그가 제자리를 찾는다.
// 단위 밖의 태그는 사람이 읽는 속성 값(WORDED)만 따로 옮긴다. value 같은 속성은 스크립트가 값으로 읽으므로 건드리지 않는다

const HANGUL = /[가-힣]/;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TOKEN = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
const ATTRIBUTE = /([\w:-]+)="([^"]*)"/g;
const WORDED = new Set(['alt', 'aria-label', 'content', 'placeholder', 'title']);
const worded = (name, value) => WORDED.has(name) && HANGUL.test(value);

// 줄바꿈과 들여쓰기는 뜻이 없으므로 한 칸으로 줄여 열쇠로 쓴다
const keyOf = (text) => text.replace(/\s+/g, ' ').trim();
// 번역이 원문의 태그를 빠뜨리거나 더하지 않았는지 본다. id 가 붙은 요소가 사라지면 스크립트가 찾지 못한다
const tagsOf = (markup) => [...markup.matchAll(TOKEN)].map(([tag]) => tag.replace(ATTRIBUTE, (whole, name, value) => (worded(name, value) ? `${name}=""` : whole))).sort().join('');

// 같은 이름의 태그가 안에 겹쳐 있어도 짝이 맞는 닫는 태그의 자리를 찾는다
const closeOf = (html, name, from) => {
  const tag = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi');
  tag.lastIndex = from;
  let depth = 1;
  for (let match = tag.exec(html); match; match = tag.exec(html)) {
    depth += match[1] ? -1 : 1;
    if (!depth) return match.index;
  }
  return html.length;
};

// 문서를 훑어 번역 단위와 단위 밖 태그의 자리를 찾는다. script · style 의 안쪽은 건너뛴다
const scan = (html) => {
  const units = [];
  const tags = [];
  const stack = [];
  let cursor = 0;
  const note = (from, to) => {
    if (stack.length && HANGUL.test(html.slice(from, to))) stack.at(-1).direct = true;
  };
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(html); match; match = TOKEN.exec(html)) {
    note(cursor, match.index);
    cursor = TOKEN.lastIndex;
    const [raw, closing, opening] = match;
    if (closing) {
      const at = stack.findLastIndex((open) => open.name === closing.toLowerCase());
      if (at === -1) continue;
      const open = stack[at];
      stack.length = at;
      if (open.direct) units.push({ from: open.inner, to: match.index });
      // 안쪽에 단위가 있으면 바깥 요소는 단위가 되지 않도록 표시를 올리지 않는다
    } else if (opening) {
      const name = opening.toLowerCase();
      tags.push({ from: match.index, to: cursor });
      if (name === 'script' || name === 'style') {
        cursor = closeOf(html, name, cursor);
        TOKEN.lastIndex = cursor;
      } else if (!VOID.has(name) && !raw.endsWith('/>')) {
        stack.push({ name, inner: cursor, direct: false });
      }
    }
  }
  // 바깥 단위가 안쪽 단위를 품으면 바깥 것 하나로 옮긴다
  units.sort((a, b) => a.from - b.from || b.to - a.to);
  const outer = [];
  for (const unit of units) {
    if (!outer.length || unit.from >= outer.at(-1).to) outer.push(unit);
  }
  return { units: outer, tags: tags.filter((tag) => !outer.some((unit) => tag.from >= unit.from && tag.to <= unit.to)) };
};

// 사전으로 문장 하나를 옮기는 함수를 만든다. 사전에 없는 원문은 missing 에 모으고 원문을 돌려준다
export const translator = (dictionary) => {
  const missing = new Set();
  const broken = new Set();
  const say = (text) => {
    if (!HANGUL.test(text)) return text;
    const found = dictionary[text];
    if (found === undefined) missing.add(text);
    return found ?? text;
  };
  const page = (html) => {
    const { units, tags } = scan(html);
    const edits = [];
    for (const { from, to } of units) {
      const inner = html.slice(from, to);
      const key = keyOf(inner);
      const found = dictionary[key];
      if (found === undefined) { missing.add(key); continue; }
      if (tagsOf(found) !== tagsOf(key)) broken.add(key);
      edits.push({ from, to, text: /^\s*/.exec(inner)[0] + found + /\s*$/.exec(inner)[0] });
    }
    for (const { from, to } of tags) {
      const tag = html.slice(from, to);
      const moved = tag.replace(ATTRIBUTE, (whole, name, value) => (worded(name, value) ? `${name}="${say(value)}"` : whole));
      if (moved !== tag) edits.push({ from, to, text: moved });
    }
    edits.sort((a, b) => b.from - a.from);
    let out = html;
    for (const edit of edits) out = out.slice(0, edit.from) + edit.text + out.slice(edit.to);
    return out;
  };
  return { say, page, missing, broken };
};

// 안쪽 주소를 그 언어의 화면으로 잇는다. 파일(스크립트 · 그림 · 문서 원본)과 서버 길(/api/)은 언어와 상관없이 한 벌이다
export const localizeLinks = (html, prefix) => html.replace(/(<(?:a\b[^>]*?\shref|form\b[^>]*?\saction)=")(\/[^"]*)"/g, (whole, head, path) => (
  path.startsWith('/api/') || /\.[a-z0-9]+(?:[?#]|$)/i.test(path) ? whole : `${head}${prefix}${path}"`
));
