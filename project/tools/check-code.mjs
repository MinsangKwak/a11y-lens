'use strict';
// 사람이 리뷰에서 매번 다시 잡던 것 가운데 기계가 볼 수 있는 것만 본다. 규칙의 이유는 project/docs/CONTRIBUTING.md 의 "코드 다듬기" 에 있다.
// pnpm verify 와 커밋 전 훅(project/tools/hooks/pre-commit)이 부른다. 외부 도구 없이 node 만으로 돈다
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../..', import.meta.url));
const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const code = tracked.filter((path) => /\.(js|mjs|ts)$/.test(path));
const text = new Map();
for (const path of [...code, ...tracked.filter((file) => file.endsWith('.html'))]) {
  try { text.set(path, readFileSync(join(root, path), 'utf8')); } catch {}
}
const problems = [];
const report = (path, line, message) => problems.push(`${path}:${line} ${message}`);

// 뜻이 넓어 무엇이 들었는지 알 수 없는 이름. 값을 한데 담아 넘기는 꾸러미가 대개 이런 이름을 갖는다
const VAGUE_NAMES = /\b(?:const|let|var)\s+(deps|opts|kwargs|extras|misc|tmp|temp|data2|helper|helpers|utils?)\b|[(,]\s*(deps|opts|kwargs|extras)\s*(?:[,)=])/;
const VAGUE_CLASS = /\bclass\s+(\w*(?:Manager|Helper|Utils?|Handler|Processor|Wrapper|Data|Info|Base|Impl)|Thing|Stuff)\b/;
const titles = new Map();

for (const path of code) {
  const source = text.get(path);
  if (source === undefined) continue;
  const lines = source.split('\n');
  if (lines[lines[0].startsWith('#!') ? 1 : 0] !== "'use strict';") report(path, 1, "첫 줄은 'use strict'; 여야 합니다");
  lines.forEach((line, index) => {
    const at = index + 1;
    const trimmed = line.trim();
    if (/^\/\*/.test(trimmed)) report(path, at, '주석은 한 줄짜리 // 로 씁니다');
    if (/^\/\/\s*[─═=*#-]{10,}\s*$/.test(trimmed)) report(path, at, '꾸밈 줄 주석을 두지 않습니다');
    if (trimmed.startsWith('//') && /\*\*[^*]+\*\*/.test(trimmed)) report(path, at, '주석에 강조 표시(**)를 쓰지 않습니다');
    const vague = VAGUE_NAMES.exec(line);
    if (vague && !trimmed.startsWith('//')) report(path, at, `이름 ${vague[1] ?? vague[2]} 은 무엇이 들었는지 말하지 않습니다`);
    const named = VAGUE_CLASS.exec(line);
    if (named && !trimmed.startsWith('//')) report(path, at, `클래스 이름 ${named[1]} 은 하는 일을 말하지 않습니다`);
    const title = /^test\((['"`])(.+?)\1/.exec(trimmed)?.[2];
    if (title) {
      if (titles.has(title)) report(path, at, `같은 이름의 테스트가 ${titles.get(title)} 에 있습니다. 같은 것을 두 번 확인하는지 봅니다`);
      else titles.set(title, `${path}:${at}`);
    }
  });
}

// 화면과 서버의 export 는 다른 파일이 쓸 때만 둔다. 엔진(core)은 공개 API 라 보지 않는다
const everything = [...text.entries()];
for (const path of code.filter((file) => /^(frontend-vanilla-js|backend-cloudflare-workers)\//.test(file))) {
  const source = text.get(path) ?? '';
  for (const match of source.matchAll(/^export (?:const|let|function|async function|class) ([A-Za-z_$][\w$]*)/gm)) {
    const name = new RegExp(`(?<![\\w$])${match[1].replace(/\$/g, '\\$')}(?![\\w$])`);
    if (match[1] === 'handle' || everything.some(([other, body]) => other !== path && name.test(body))) continue;
    report(path, source.slice(0, match.index).split('\n').length, `export ${match[1]} 을 다른 파일이 쓰지 않습니다. export 를 떼거나 지웁니다`);
  }
}

// 화면의 색 · 간격 · 글자 크기 · 모서리 · 그림자는 변수로만 쓴다. 변수를 정하는 줄(--이름: 값)만 날값을 가진다
// kit/ 은 design-guide 가 만든 파일을 그대로 둔 것이라 보지 않는다
const SPACING = /(?<![\w-])(?:margin|padding|gap|row-gap|column-gap)(?:-[a-z-]+)?\s*:\s*([^;{}]+)/g;
const outsideParens = (value) => value.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '');
for (const path of tracked.filter((file) => file.endsWith('.css') && !file.endsWith('fonts.css') && !file.startsWith('frontend-vanilla-js/kit/'))) {
  readFileSync(join(root, path), 'utf8').split('\n').forEach((line, index) => {
    const at = index + 1;
    const rule = line.replace(/--[\w-]+\s*:[^;]+;?/g, '');
    if (/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i.test(rule)) report(path, at, '색은 변수로 씁니다');
    for (const match of rule.matchAll(SPACING)) {
      if (/(?:^|\s)\d*\.?\d+rem\b/.test(outsideParens(match[1]))) report(path, at, '간격은 --space-* 변수로 씁니다');
    }
    if (/font-size:\s*\d*\.?\d+(?:rem|px)|\bfont:\s*(?:\d{3} )?\d*\.?\d+(?:rem|px)/.test(rule)) report(path, at, '글자 크기는 --text-* 변수로 씁니다');
    if (/border(?:-[a-z-]+)?-radius:\s*(?!0\b|inherit\b|var\(--radius-[\w-]+\)\s*[;}])\S/.test(rule)) report(path, at, '모서리는 --radius-* 변수로 씁니다');
    if (/box-shadow:\s*(?!inset 0 -?\d+px currentColor|none\b|var\(--[\w-]+\)\s*[;}])\S/.test(rule)) report(path, at, '그림자는 변수로 씁니다');
  });
}

// 엔진은 타입을 느슨하게 푸는 표기를 쓰지 않는다
for (const path of code.filter((file) => /^project\/engine-typescript\/[^/]+\/src\/.*\.ts$/.test(file))) {
  (text.get(path) ?? '').split('\n').forEach((line, index) => {
    if (line.trim().startsWith('//')) return;
    const loose = /:\s*any\b|\bas any\b|<any>|\bFunction\b|@ts-ignore|@ts-expect-error|as unknown as/.exec(line);
    if (loose) report(path, index + 1, `${loose[0].trim()} 대신 실제 타입을 적습니다`);
  });
}

// 내려보내는 코드에 임시 표시와 지어낸 값을 두지 않는다. 테스트는 확인하는 것이 있어야 한다
for (const path of code) {
  const source = text.get(path) ?? '';
  if (/^(frontend-vanilla-js|backend-cloudflare-workers)\//.test(path) && !path.endsWith('axe.min.js')) {
    source.split('\n').forEach((line, index) => {
      const mark = /\b(?:TODO|FIXME|XXX|HACK)\b|\blorem ipsum\b|\b(?:mock|dummy|fake)[A-Z_]\w*/.exec(line);
      if (mark) report(path, index + 1, `${mark[0]} 는 내려보내는 코드에 두지 않습니다`);
    });
  }
  if (!/\.test\.(?:mjs|js|ts)$/.test(path)) continue;
  for (const body of source.split(/\n(?=test\()/).slice(1)) {
    if (/\bassert\b|\bforAll\(|\bexpect\w*\(/.test(body)) continue;
    report(path, source.indexOf(body) === -1 ? 1 : source.slice(0, source.indexOf(body)).split('\n').length, `테스트 ${/^test\((['"`])(.+?)\1/.exec(body)?.[2] ?? ''} 가 아무것도 확인하지 않습니다`);
  }
}

// 루트는 세 폴더로 두고, 화면과 서버 폴더는 두 단계까지만 내려간다
const ROOTS = new Set(['.github', '.gitignore', 'LICENSE', 'README.md', 'backend-cloudflare-workers', 'frontend-vanilla-js', 'project']);
for (const path of tracked) {
  const parts = path.split('/');
  if (!ROOTS.has(parts[0])) report(path, 1, '루트에는 frontend-vanilla-js · backend-cloudflare-workers · project 만 둡니다');
  if (parts[0] === 'frontend-vanilla-js' && parts.length > 3) report(path, 1, '화면 폴더는 두 단계까지만 내려갑니다');
  if (parts[0] === 'backend-cloudflare-workers' && parts.length > 4) report(path, 1, '서버 폴더는 세 단계까지만 내려갑니다');
}

// 문서와 화면 글은 확인할 수 있는 사실을 적는다. 꾸미는 말은 쓰지 않는다
const FILLER = /다양한|강력한|혁신|손쉽게|간편하게|완벽한|최고의|놀라운|스마트한|매끄러운|직관적|차별화|압도적/;
for (const path of tracked.filter((file) => /\.(md|html)$/.test(file))) {
  let body = text.get(path);
  if (body === undefined) { try { body = readFileSync(join(root, path), 'utf8'); } catch { continue; } }
  body.split('\n').forEach((line, index) => {
    const word = FILLER.exec(line.replace(/`[^`]*`/g, ''));
    if (word) report(path, index + 1, `"${word[0]}" 대신 무엇이 어떻게 되는지 적습니다`);
  });
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n코드 규칙에 어긋난 곳 ${problems.length}건. 규칙은 project/docs/CONTRIBUTING.md 의 "코드 다듬기" 에 있습니다.`);
  process.exit(1);
}
console.log(`코드 규칙 확인: 파일 ${code.length}개, 어긋난 곳 없음`);
