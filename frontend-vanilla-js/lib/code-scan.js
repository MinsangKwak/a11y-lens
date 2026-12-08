'use strict';
// 코드 레퍼런스 분석. 선택한 HTML · JS 를 실행하지 않고 글자로만 읽어 버튼 클래스와 팝업 구현 위치를 센다.
// 파서 라이브러리(parse5 · acorn)를 들이지 않고 작은 어휘 분석기로 읽는다 — 저장소에 새 의존성을 넣지 않기 위해서다(작업 지침).
// 그 대가로 완전한 구문 해석이 아니다. 놓치거나 잘못 셀 수 있는 자리는 "후보" 로 부르고 원문 위치를 함께 보여 준다

import { LIMITS, sizeText } from './limits.js';
import { t } from './i18n.js';

export { LIMITS, sizeText };

// 레이어 팝업을 가리키는 흔한 이름. 클래스·id 의 단어 경계로만 본다
const LAYER = /(?:^|[.#_\s-])(?:layer(?:popup|pop)?|modal|dialog|popup[-_]?layer)(?:$|[.#_\s-])/i;
const BUTTON_CLASS = /(^|[-_])(btn|button)([-_]|$)/i;
// 근거 원문은 항목마다 이만큼만 남긴다. 결과가 수천 줄이 되면 아무도 읽지 않는다
const MAX_HITS = 15;
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);

const lineStarts = (text) => {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
};

const lineAt = (starts, offset) => {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
};

// 속성값의 문자 참조. 인라인 이벤트 안의 &quot; 를 풀어야 JS 로 읽힌다
const decode = (s) => s.replace(/&(quot|apos|amp|lt|gt|#39|#34);/g, (_, n) => ({ quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', '#39': "'", '#34': '"' })[n]);

// 주석과 문자열 안쪽을 공백으로 지운 사본을 만든다. 길이와 줄바꿈은 그대로라 원문의 위치를 그대로 쓸 수 있다.
// 문자열 안의 "window.open(" 같은 글자를 호출로 세지 않기 위해서다
const mask = (code) => {
  const out = code.split('');
  let i = 0;
  let open = false;
  // 정규식 리터럴인지 나눗셈인지는 앞 글자로 가린다. 완전하지 않지만 흔한 코드에서는 맞는다
  let prev = '';
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  while (i < code.length) {
    const c = code[i];
    const n = code[i + 1];
    if (c === '/' && n === '/') {
      const end = code.indexOf('\n', i);
      const stop = end === -1 ? code.length : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === '/' && n === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) open = true;
      const stop = end === -1 ? code.length : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === '`' || (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev)))) {
      let k = i + 1;
      let inClass = false;
      while (k < code.length) {
        const d = code[k];
        if (d === '\\') { k += 2; continue; }
        if (c === '/') {
          if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) break;
          else if (d === '\n') break;
        } else if (d === c) break;
        else if (d === '\n' && c !== '`') break;
        k++;
      }
      if (k >= code.length) open = true;
      blank(i + 1, Math.min(k, code.length));
      i = k + 1;
      prev = c === '/' ? ')' : '"';
      continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return { masked: out.join(''), open };
};

// 여는 괄호부터 짝이 맞는 닫는 괄호까지 읽어 최상위 쉼표로 인자를 나눈다
const callArgs = (masked, code, at) => {
  let depth = 0;
  let start = at + 1;
  const args = [];
  for (let k = at; k < masked.length; k++) {
    const c = masked[k];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        const last = code.slice(start, k).trim();
        if (last || args.length) args.push(last);
        return { args, end: k };
      }
    } else if (c === ',' && depth === 1) {
      args.push(code.slice(start, k).trim());
      start = k + 1;
    }
  }
  return { args, end: masked.length - 1 };
};

// 글자 그대로 적힌 문자열이면 값을, 변수·식이면 undefined 를 돌려준다
const literal = (arg) => {
  if (!arg) return undefined;
  const m = arg.match(/^(['"])([\s\S]*)\1$/) || arg.match(/^`([^`$]*)`$/);
  if (!m) return undefined;
  return m.length === 3 ? m[2] : m[1];
};

const classifyOpen = (args) => {
  const target = args[1];
  const name = literal(target);
  const features = literal(args[2]) ?? '';
  if (name !== undefined && ['_self', '_parent', '_top'].includes(name.toLowerCase())) return t('기존 창 이동 · window.open');
  if (target && name === undefined) return t('대상 확인 필요 · window.open');
  if (/(?:^|,)\s*(?:width|height|popup)\b/i.test(features)) return t('윈도우 팝업 요청');
  return t('창·탭 열기 요청');
};

const scanScript = (code, firstLine, path, record, warnings) => {
  const { masked, open } = mask(code);
  if (open) warnings.push(t('{path}:{firstLine} · 주석이나 문자열의 끝을 찾지 못해 그 뒤를 읽지 않았습니다.', { path, firstLine }));
  const starts = lineStarts(code);
  // 근거는 호출이 시작된 줄의 앞부분부터 보여 준다. 어떤 요소에 대한 호출인지가 대개 그 앞에 있다
  // 압축된 한 줄짜리 코드에서는 줄 머리가 멀어서 60자까지만 거슬러 올라간다
  const hit = (at, end) => {
    const line = lineAt(starts, at);
    const from = Math.max(starts[line - 1], at - 60);
    return { path, line: firstLine + line - 1, snippet: code.slice(from, Math.min(end + 1, from + 200)).trim() };
  };

  for (const m of masked.matchAll(/\bwindow\s*\.\s*open\s*\(/g)) {
    const paren = m.index + m[0].length - 1;
    const { args, end } = callArgs(masked, code, paren);
    record(classifyOpen(args), hit(m.index, end));
  }
  for (const m of masked.matchAll(/\.\s*showModal\s*\(/g)) {
    const { end } = callArgs(masked, code, m.index + m[0].length - 1);
    record(t('레이어 열기 후보 · showModal'), hit(m.index + 1, end));
  }
  for (const m of masked.matchAll(/\.\s*modal\s*\(/g)) {
    const { args, end } = callArgs(masked, code, m.index + m[0].length - 1);
    if (literal(args[0]) === 'show') record(t('레이어 열기 후보 · modal'), hit(m.index + 1, end));
  }
  // $(".help_layer").fadeIn() 처럼 레이어 이름의 요소를 드러내는 호출
  for (const m of masked.matchAll(/(?:\$|\bjQuery)\s*\(/g)) {
    const first = callArgs(masked, code, m.index + m[0].length - 1);
    const selector = literal(first.args[0]);
    if (typeof selector !== 'string' || !LAYER.test(selector)) continue;
    const rest = masked.slice(first.end + 1).match(/^\s*\.\s*(show|fadeIn|slideDown|addClass)\s*\(/);
    if (!rest) continue;
    const call = callArgs(masked, code, first.end + rest[0].length);
    const shows = rest[1] !== 'addClass' || /^(on|open|active|show|visible|is[-_]open)$/.test(literal(call.args[0]) ?? '');
    if (shows) record(t('커스텀 레이어 표시 후보'), hit(m.index, call.end));
  }
};

const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const TAG = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;

const scanHtml = (content, path, add, warnings, counter) => {
  const starts = lineStarts(content);
  TAG.lastIndex = 0;
  let m;
  while ((m = TAG.exec(content))) {
    if (!m[1]) continue;
    const tag = m[1].toLowerCase();
    const at = m.index;
    const attrs = new Map();
    const attrLines = new Map();
    const attrText = m[2] || '';
    const attrBase = at + 1 + m[1].length;
    for (const a of attrText.matchAll(ATTR)) {
      const key = a[1].toLowerCase();
      if (attrs.has(key)) continue;
      attrs.set(key, decode(a[2] ?? a[3] ?? a[4] ?? ''));
      attrLines.set(key, lineAt(starts, attrBase + a.index));
    }
    const line = lineAt(starts, at);
    const hit = { path, line, snippet: content.slice(at, Math.min(at + m[0].length, at + 200)) };
    const names = (attrs.get('class') || '').trim().split(/\s+/).filter(Boolean);
    const role = (attrs.get('role') || '').toLowerCase();
    const type = (attrs.get('type') || '').toLowerCase();
    const button = tag === 'button' || role === 'button'
      || (tag === 'input' && ['button', 'submit', 'reset', 'image'].includes(type))
      || (tag === 'a' && names.some((n) => BUTTON_CLASS.test(n)));
    if (button) {
      counter.buttons += 1;
      for (const name of new Set(names)) add('classes', name, hit);
    }
    if (tag === 'dialog' || role === 'dialog' || role === 'alertdialog') add('popups', t('레이어 대화상자 마크업'), hit);
    else if (['div', 'section', 'aside'].includes(tag) && LAYER.test([attrs.get('id') || '', ...names].join(' '))) add('popups', t('커스텀 레이어 마크업 후보'), hit);

    for (const [key, value] of attrs) {
      if (key.startsWith('on') && value) scanScript(value, attrLines.get(key), path, (name, h) => add('popups', name, h), warnings);
    }

    if (RAW_TEXT.has(tag)) {
      // 스크립트·스타일 본문 안의 "<div" 를 태그로 읽지 않도록 닫는 태그까지 건너뛴다
      const close = content.toLowerCase().indexOf('</' + tag, TAG.lastIndex);
      const end = close === -1 ? content.length : close;
      const js = tag === 'script' && !attrs.has('src') && /^(module|(?:application|text)\/(?:javascript|ecmascript))?$/.test(type);
      if (js) scanScript(content.slice(TAG.lastIndex, end), lineAt(starts, TAG.lastIndex), path, (name, h) => add('popups', name, h), warnings);
      TAG.lastIndex = end;
    }
  }
};

const ranked = (map) => [...map.values()]
  .map((s) => ({ name: s.name, count: s.count, files: s.files.size, hits: s.hits }))
  .sort((a, b) => b.count - a.count || b.files - a.files || a.name.localeCompare(b.name));

// sources: [{ path, content }]
export const scanSources = (sources) => {
  const maps = { classes: new Map(), popups: new Map() };
  const warnings = [];
  const counter = { buttons: 0 };
  const add = (kind, name, hit) => {
    const map = maps[kind];
    let stat = map.get(name);
    if (!stat) {
      stat = { name, count: 0, files: new Set(), hits: [] };
      map.set(name, stat);
    }
    stat.count += 1;
    stat.files.add(hit.path);
    if (stat.hits.length < MAX_HITS) stat.hits.push(hit);
  };
  for (const { path, content } of sources) {
    if (/\.[cm]?js$/i.test(path)) scanScript(content, 1, path, (name, hit) => add('popups', name, hit), warnings);
    else scanHtml(content, path, add, warnings, counter);
  }
  return { classes: ranked(maps.classes), popups: ranked(maps.popups), warnings, fileCount: sources.length, buttonCount: counter.buttons };
};

// 파일 선택 단계의 제한. 값은 limits.js 한 곳에 있다
const SKIP_DIR = /(^|\/)(node_modules|dist|build|\.git)\//;
// 끌어다 놓은 폴더를 훑을 때 들어가지 않을 폴더. 들어갔다 버리면 node_modules 에서 멈춘 것처럼 보인다
export const isSkippedDir = (name) => SKIP_DIR.test(`${name}/`);

// 고른 파일 중 분석할 것을 가린다. File 대신 { name, path, size } 만 받아 node 테스트에서도 쓴다
export const pickFiles = (files) => {
  const candidates = files.filter((f) => /\.(html?|[cm]?js)$/i.test(f.name) && !SKIP_DIR.test(f.path || ''));
  const total = candidates.reduce((sum, f) => sum + f.size, 0);
  // 한도를 넘어도 얼마나 넘었는지 보여 줄 수 있게 사용량은 늘 함께 돌려준다
  const usage = { count: candidates.length, bytes: total, skipped: files.length - candidates.length };
  const stop = (error) => ({ error, ...usage });
  if (!candidates.length) return stop(t('분석할 HTML · HTM · JS · MJS · CJS 파일이 없습니다.'));
  if (candidates.length > LIMITS.files) return stop(t('파일이 {length}개입니다. 한 번에 {files}개까지 분석합니다. 하위 폴더를 골라 주세요.', { length: candidates.length, files: LIMITS.files }));
  const big = candidates.find((f) => f.size > LIMITS.perFile);
  if (big) return stop(t('{0} 이 {1} 입니다. 파일 하나는 {2} 까지 읽습니다. 압축·번들된 파일은 빼 주세요.', { 0: big.path || big.name, 1: sizeText(big.size), 2: sizeText(LIMITS.perFile) }));
  if (total > LIMITS.total) return stop(t('합계가 {0} 입니다. {1} 까지 분석합니다. 범위를 좁혀 주세요.', { 0: sizeText(total), 1: sizeText(LIMITS.total) }));
  return { files: candidates, ...usage };
};

// 실제 프로젝트 없이도 흐름을 볼 수 있는 예제
export const SAMPLE_SOURCES = [
  { path: 'html/member/join.html', content: '<button class="btn btn_primary">가입하기</button>\n<button class="btn btn_line" onclick="window.open(\'/terms\', \'terms\', \'width=680,height=520\')">이용약관</button>' },
  { path: 'html/account/confirm.html', content: '<button class="btn btn_primary" onclick="document.querySelector(\'#confirm\').showModal()">인증하기</button>\n<dialog id="confirm" aria-label="인증 확인">\n  <button class="btn btn_line">닫기</button>\n</dialog>' },
  { path: 'html/help/search.html', content: '<a href="/help" class="btn btn_primary">도움말 보기</a>\n<button class="btn btn_text">검색 취소</button>\n<div class="help_layer">검색 도움말</div>\n<script>\n// window.open("/ignored") 는 주석이라 세지 않는다\nfunction showHelp() { $(".help_layer").fadeIn(); }\n</script>' },
];
