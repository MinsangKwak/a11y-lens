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

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n코드 규칙에 어긋난 곳 ${problems.length}건. 규칙은 project/docs/CONTRIBUTING.md 의 "코드 다듬기" 에 있습니다.`);
  process.exit(1);
}
console.log(`코드 규칙 확인: 파일 ${code.length}개, 어긋난 곳 없음`);
