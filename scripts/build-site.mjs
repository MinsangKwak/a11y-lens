'use strict';
// 소개 페이지를 dist/site 로 모은다. wrangler.jsonc 의 assets.directory 가 이 자리를 가리킨다.
// 체험 페이지가 쓰는 core 빌드 산출물과 axe-core를 함께 모은다.
import { cp, mkdir, rm, readdir, stat, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { renderApiIndex, renderApiReference, renderSchemas } from './lib/api-reference.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

// 로그인(주소 검사 · 사용량 · 요금제)은 wrangler.jsonc 에 Supabase 주소와 공개 키가 둘 다 있을 때만 켠다.
// 꺼진 빌드에서는 그 화면과 문구를 통째로 뺀다 — 서버가 받지 않는 기능을 페이지가 있는 것처럼 말하지 않게 한다(지침 7장)
// 시험은 SITE_LOGIN · SITE_OUT 으로 설정과 무관하게 두 빌드를 모두 만든다
const wrangler = await readFile(join(root, 'wrangler.jsonc'), 'utf8');
const setting = (name) => new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`).exec(wrangler)?.[1] ?? '';
const login = process.env.SITE_LOGIN ? process.env.SITE_LOGIN === 'on' : Boolean(setting('SUPABASE_URL') && setting('SUPABASE_PUBLISHABLE_KEY'));
const out = join(root, 'dist', process.env.SITE_OUT || 'site');

// <!-- @login --> … <!-- @/login --> 는 켜진 빌드에만, @nologin 은 꺼진 빌드에만 남긴다
const block = (name) => new RegExp(`[ \\t]*<!-- @${name} -->\\n?([\\s\\S]*?)[ \\t]*<!-- @/${name} -->\\n?`, 'g');
const gate = (html) => html.replace(block(login ? 'login' : 'nologin'), '$1').replace(block(login ? 'nologin' : 'login'), '');

const engine = join(root, 'packages', 'core', 'dist');
const built = await stat(join(engine, 'index.js')).catch(() => null);
if (!built) {
  console.error('packages/core/dist 가 없습니다. pnpm --filter @a11y-lens/core build 를 먼저 실행하세요.');
  process.exit(1);
}
const { AXE_RULES } = await import('../packages/core/dist/axe.js');

// 지난 빌드가 남긴 파일이 함께 올라가지 않게 매번 비운다
await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'assets'), { recursive: true });
await cp(join(root, 'site'), out, { recursive: true });
const sharedStyles = ['assets/fonts.css', 'site.css', 'lib/entry.css'];
const sheets = await Promise.all(sharedStyles.map((file) => readFile(join(out, file), 'utf8')));
await writeFile(join(out, 'site.css'), sheets.join('\n'));
// 만든 사람 소개와 문의 이메일은 site/author.json 한 곳에서 받는다. 비어 있는 값은 그 문장째 싣지 않는다 —
// 정해지지 않은 연락처를 "등록 예정" 같은 자리표시로 내보내지 않으려는 것이다
const author = JSON.parse(await readFile(join(root, 'site', 'author.json'), 'utf8'));
const escapeHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const email = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(author.email ?? '') ? author.email : '';
const httpsUrl = (raw) => {
  try { return new URL(raw).protocol === 'https:' ? new URL(raw).href : ''; } catch { return ''; }
};
const authorHtml = (html) => {
  const filled = { name: author.name?.trim(), role: author.role?.trim(), email, portfolio: httpsUrl(author.portfolio), github: httpsUrl(author.github) };
  let out = html;
  for (const [key, value] of Object.entries(filled)) {
    // <!-- @author:email -->…<!-- @/author:email --> 는 값이 있을 때만 남기고, 안의 {email} 을 값으로 바꾼다
    const part = new RegExp(`[ \\t]*<!-- @author:${key} -->\\n?([\\s\\S]*?)[ \\t]*<!-- @/author:${key} -->\\n?`, 'g');
    out = out.replace(part, value ? (_, inner) => inner.replaceAll(`{${key}}`, escapeHtml(value)) : '');
  }
  // 이름이 없으면 소개 묶음 전체를 뺀다
  const whole = /[ \t]*<!-- @author -->\n?([\s\S]*?)[ \t]*<!-- @\/author -->\n?/g;
  return out.replace(whole, filled.name ? '$1' : '');
};
// 메뉴는 한 벌만 두고 빌드에서 페이지마다 끼운다. 페이지마다 손으로 복사하면 메뉴를 하나 더할 때 한 곳을 빠뜨린다
// 현재 위치(aria-current)는 페이지 주소로 정한다. 스크립트 없이도 읽히도록 빌드 시점에 넣는다
const nav = await readFile(join(root, 'site', '_partials', 'nav.html'), 'utf8');
const footer = await readFile(join(root, 'site', '_partials', 'footer.html'), 'utf8');
await rm(join(out, '_partials'), { recursive: true, force: true });
await rm(join(out, 'author.json'), { force: true });
if (!login) {
  for (const dir of ['account', 'pricing', 'privacy', 'terms', 'developers', 'admin']) await rm(join(out, dir), { recursive: true, force: true });
}
for (const file of await readdir(out, { recursive: true })) {
  if (!file.endsWith('.html')) continue;
  const path = join(out, file);
  let html = await readFile(path, 'utf8');
  if (!html.includes('<!-- @nav -->')) continue;
  const name = file.split('\\').join('/');
  const here = name === 'index.html' ? '/' : name.endsWith('/index.html') ? '/' + name.slice(0, -'index.html'.length) : null;
  const marked = here ? nav.replace(`href="${here}">`, `href="${here}" aria-current="page">`) : nav;
  if (name === 'try/index.html') html = html.replace('<!-- @rule-count -->', String(AXE_RULES.length));
  // API 문서는 OpenAPI 원본 한 벌에서 만든다. 화면과 원본이 따로 적혀 어긋나는 일을 막는다
  if (name === 'developers/index.html') {
    const spec = JSON.parse(await readFile(join(root, 'site', 'developers', 'openapi.json'), 'utf8'));
    html = html.replace('<!-- @api-version -->', spec.info.version).replace('<!-- @api-index -->', renderApiIndex(spec)).replace('<!-- @api-reference -->', renderApiReference(spec)).replace('<!-- @api-schemas -->', renderSchemas(spec));
  }
  html = authorHtml(gate(html.replace('<!-- @nav -->\n', marked).replace('<!-- @footer -->', footer)));
  if (login) {
    // 사용량 표시는 모든 페이지의 메뉴에 붙으므로 그 스타일도 빌드에서 한 번에 끼운다
    if (!html.includes('href="/lib/account.css"')) {
      html = html.replace('  </head>', '    <link rel="stylesheet" href="/lib/account.css" />\n  </head>');
    }
    // 서버를 부르는 페이지만 같은 출처로의 연결을 연다. 나머지는 'none' 그대로라 고른 파일이 서버로 갈 길이 없다
    if (html.includes('name="a11y-lens-api"')) html = html.replace("connect-src 'none'", "connect-src 'self'");
  }
  await writeFile(path, html);
}

// 체험 페이지의 엔진. core 의 빌드 산출물과 CLI 가 쓰는 axe-core 를 그대로 올린다 — 잣대를 한 벌로 유지한다
await mkdir(join(out, 'engine'), { recursive: true });
for (const name of await readdir(engine)) {
  if (name.endsWith('.js')) await cp(join(engine, name), join(out, 'engine', name));
}
const fromCli = createRequire(join(root, 'packages', 'cli', 'package.json'));
await cp(fromCli.resolve('axe-core/axe.min.js'), join(out, 'engine', 'axe.min.js'));

const files = await readdir(out, { recursive: true });
let bytes = 0;
for (const file of files) {
  const info = await stat(join(out, file));
  if (info.isFile()) bytes += info.size;
}
console.log(`${out.slice(root.length)}: ${files.length}개 항목, ${bytes}바이트, 로그인 ${login ? '켬' : '끔'}`);

