'use strict';
// 웹 화면을 dist/site 로 모은다. wrangler.jsonc 의 assets.directory 가 이 자리를 가리킨다.
// 체험 페이지가 쓰는 core 빌드 산출물과 axe-core를 함께 모은다.
import { cp, mkdir, rm, readdir, stat, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { renderApiIndex, renderApiReference, renderSchemas } from './lib/api-reference.mjs';
import { renderChanges } from './lib/changelog.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

// 로그인(주소 검사 · 사용량 · 요금제)은 wrangler.jsonc 에 Supabase 주소와 공개 키가 둘 다 있을 때만 켠다.
// 꺼진 빌드에서는 그 화면과 문구를 통째로 뺀다 — 서버가 받지 않는 기능을 페이지가 있는 것처럼 말하지 않게 한다(작업 지침)
// 시험은 SITE_LOGIN · SITE_OUT 으로 설정과 무관하게 두 빌드를 모두 만든다
const wrangler = await readFile(join(root, 'backend-cloudflare-workers', 'wrangler.jsonc'), 'utf8');
const setting = (name) => new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`).exec(wrangler)?.[1] ?? '';
const login = process.env.SITE_LOGIN ? process.env.SITE_LOGIN === 'on' : Boolean(setting('SUPABASE_URL') && setting('SUPABASE_PUBLISHABLE_KEY'));
const out = join(root, 'dist', process.env.SITE_OUT || 'site');
// 사이트의 대표 주소. wrangler.jsonc 의 SITE_ORIGIN 한 곳에서 받아 canonical · 링크 미리보기 · sitemap · robots · API 문서에 쓴다.
// 비어 있으면 그 표시들을 싣지 않는다 — 주소가 바뀌면 그 한 줄만 고친다
const origin = (() => {
  try {
    const url = new URL(process.env.SITE_ORIGIN ?? setting('SITE_ORIGIN'));
    return url.protocol === 'https:' ? url.origin : '';
  } catch { return ''; }
})();
// 검색에 싣지 않는 화면. 로그인한 본인의 기록과 운영 수치라 검색 결과에 나올 이유가 없다
// 개선 보드 · 제출용 보고서는 이 브라우저의 작업이고, 공유받은 결과는 주소를 아는 사람만 본다
const PRIVATE_PAGES = ['/account/', '/history/', '/admin/', '/board/', '/report/', '/shared/'];
const SHARE_IMAGE = '/assets/share.png';
// 방문 분석(Google Analytics 4). 측정 ID는 wrangler.jsonc 의 GA_MEASUREMENT_ID 한 곳에서 받는다. 비어 있으면 아무것도 싣지 않는다.
// 처리방침이 있는 켠 빌드에만 넣는다 — 동의를 구하면서 읽을 안내가 없는 화면을 만들지 않으려는 것이다
const gaId = (() => {
  const id = process.env.GA_MEASUREMENT_ID ?? setting('GA_MEASUREMENT_ID');
  return login && /^G-[A-Z0-9]{4,20}$/.test(id) ? id : '';
})();
// 분석을 넣지 않는 화면. 본인의 기록과 운영 수치, 받은 사람만 아는 공유 주소는 밖으로 알릴 이유가 없다
const NO_ANALYTICS = ['/account/', '/history/', '/admin/', '/shared/'];
const GA_HOSTS = 'https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com';
const analyticsHtml = (html, here) => {
  if (!gaId || !here || NO_ANALYTICS.includes(here)) return html;
  // 구글 주소만 더 연다. 스크립트는 동의한 뒤에 /lib/analytics.js 가 불러온다
  const policy = html
    .replace("script-src 'self'", "script-src 'self' https://*.googletagmanager.com")
    .replace("img-src 'self'", "img-src 'self' https://*.google-analytics.com https://*.googletagmanager.com")
    .replace("connect-src 'none'", `connect-src ${GA_HOSTS}`)
    .replace("connect-src 'self'", `connect-src 'self' ${GA_HOSTS}`);
  return policy.replace('  </head>', `    <meta name="a11y-lens-ga" content="${gaId}" />\n    <script type="module" src="/lib/analytics.js"></script>\n  </head>`);
};
// 검색 도구의 소유 확인. 네이버는 첫 화면의 meta, 다음은 robots.txt 의 한 줄로 확인한다. 값이 없으면 싣지 않는다
const naver = (() => {
  const value = process.env.NAVER_SITE_VERIFICATION ?? setting('NAVER_SITE_VERIFICATION');
  return /^[A-Za-z0-9_-]{8,80}$/.test(value) ? value : '';
})();
const daum = (() => {
  const value = (process.env.DAUM_WEBMASTER_PIN ?? setting('DAUM_WEBMASTER_PIN')).replace(/^#?DaumWebMasterTool:/, '');
  return /^[A-Za-z0-9:+/=_-]{8,200}$/.test(value) ? value : '';
})();

// <!-- @login --> … <!-- @/login --> 는 켜진 빌드에만, @nologin 은 꺼진 빌드에만 남긴다
const block = (name) => new RegExp(`[ \\t]*<!-- @${name} -->\\n?([\\s\\S]*?)[ \\t]*<!-- @/${name} -->\\n?`, 'g');
const gate = (html) => html.replace(block(login ? 'login' : 'nologin'), '$1').replace(block(login ? 'nologin' : 'login'), '');

const engine = join(root, 'project', 'engine-typescript', 'core', 'dist');
const built = await stat(join(engine, 'index.js')).catch(() => null);
if (!built) {
  console.error('project/engine-typescript/core/dist 가 없습니다. pnpm --filter @a11y-lens/core build 를 먼저 실행하세요.');
  process.exit(1);
}
const { AXE_RULES } = await import('../engine-typescript/core/dist/axe.js');

// 지난 빌드가 남긴 파일이 함께 올라가지 않게 매번 비운다
await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'assets'), { recursive: true });
await cp(join(root, 'frontend-vanilla-js'), out, { recursive: true });
// design-guide 키트(토큰 · 테마 · 컴포넌트)를 앞에 두고 이 사이트의 틀을 뒤에 둔다. 한 파일로 모아 첫 화면의 요청을 줄인다
const sharedStyles = ['assets/fonts.css', 'kit/tokens.css', 'kit/liquid-glass.css', 'kit/components.css', 'site.css', 'lib/entry.css'];
const sheets = await Promise.all(sharedStyles.map((file) => readFile(join(out, file), 'utf8')));
await writeFile(join(out, 'site.css'), sheets.join('\n'));
// 만든 사람의 GitHub 주소와 문의 이메일은 frontend-vanilla-js/author.json 한 곳에서 받는다. 비어 있는 값은 그 문장째 싣지 않는다 —
// 정해지지 않은 연락처를 "등록 예정" 같은 자리표시로 내보내지 않으려는 것이다
const author = JSON.parse(await readFile(join(root, 'frontend-vanilla-js', 'author.json'), 'utf8'));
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
  // 화면에는 이름 대신 GitHub 주소만 보인다. 주소가 없으면 소개 묶음 전체를 뺀다
  const whole = /[ \t]*<!-- @author -->\n?([\s\S]*?)[ \t]*<!-- @\/author -->\n?/g;
  return out.replace(whole, filled.github ? '$1' : '');
};
// 메뉴는 한 벌만 두고 빌드에서 페이지마다 끼운다. 페이지마다 손으로 복사하면 메뉴를 하나 더할 때 한 곳을 빠뜨린다
// 현재 위치(aria-current)는 페이지 주소로 정한다. 스크립트 없이도 읽히도록 빌드 시점에 넣는다
const nav = await readFile(join(root, 'frontend-vanilla-js', '_partials', 'nav.html'), 'utf8');
const footer = await readFile(join(root, 'frontend-vanilla-js', '_partials', 'footer.html'), 'utf8');
await rm(join(out, '_partials'), { recursive: true, force: true });
await rm(join(out, 'kit'), { recursive: true, force: true });
await rm(join(out, 'author.json'), { force: true });
const indexed = [];
// 화면마다 대표 주소와 링크 미리보기 표시를 넣는다. 제목과 설명은 그 화면의 것을 그대로 쓴다
const shareHtml = (html, here) => {
  if (!origin || !here) return html;
  if (PRIVATE_PAGES.includes(here) || html.includes('name="robots"')) {
    return html.includes('name="robots"') ? html : html.replace('  </head>', '    <meta name="robots" content="noindex, nofollow" />\n  </head>');
  }
  const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'A11y Lens';
  const description = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '';
  indexed.push(here);
  const lines = [
    `<link rel="canonical" href="${origin}${here}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="A11y Lens" />',
    '<meta property="og:locale" content="ko_KR" />',
    `<meta property="og:title" content="${title}" />`,
    description ? `<meta property="og:description" content="${description}" />` : '',
    `<meta property="og:url" content="${origin}${here}" />`,
    `<meta property="og:image" content="${origin}${SHARE_IMAGE}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="A11y Lens, 웹 접근성 검사" />',
    '<meta name="twitter:card" content="summary_large_image" />',
  ].filter(Boolean);
  // 첫 화면에는 검색 엔진이 읽는 구조화 데이터(schema.org)를 넣는다. 실행되지 않는 자료 블록이라 화면의 보안 정책과 부딪치지 않는다
  if (here === '/') {
    const data = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', '@id': `${origin}/#site`, url: `${origin}/`, name: 'A11y Lens', inLanguage: 'ko' },
        {
          '@type': 'WebApplication', '@id': `${origin}/#app`, url: `${origin}/`, name: 'A11y Lens', alternateName: '웹 접근성 검사',
          description, inLanguage: 'ko', applicationCategory: 'DeveloperApplication', operatingSystem: 'Web', browserRequirements: 'JavaScript 필요',
          image: `${origin}${SHARE_IMAGE}`, isAccessibleForFree: true,
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' },
        },
      ],
    };
    lines.push(`<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`);
  }
  return html.replace('  </head>', lines.map((line) => `    ${line}\n`).join('') + '  </head>');
};
// 화면을 마지막으로 고친 날. 저장소 기록에서 읽고, 기록이 없는 환경에서는 적지 않는다
const changedOn = (here) => {
  try {
    const day = execFileSync('git', ['log', '-1', '--format=%cs', '--', `frontend-vanilla-js${here}`.replace(/\/$/, here === '/' ? '/index.html' : '')], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '';
  } catch { return ''; }
};
if (!login) {
  for (const dir of ['account', 'pricing', 'privacy', 'terms', 'developers', 'admin', 'shared']) await rm(join(out, dir), { recursive: true, force: true });
}
// 화면이 부르는 모듈을 머리에서 미리 알린다. 모듈은 받아서 읽어야 다음 import 가 보이므로,
// 알리지 않으면 import 깊이만큼 왕복이 이어진다. 빌드가 import 를 끝까지 따라가 한 번에 받게 한다.
// 누를 때 부르는 import() 는 넣지 않는다. 쓰지 않을 수도 있는 코드까지 미리 받지 않는다.
// 화면을 열자마자 부르는 import() 는 그 화면이 modulepreload 로 직접 적어 두고, 빌드는 거기서부터 다시 따라간다
const importsOf = new Map();
const staticImports = async (file) => {
  if (!importsOf.has(file)) {
    const source = await readFile(join(out, file), 'utf8').catch(() => '');
    const found = [...source.matchAll(/^\s*(?:import\s+(?:[\w*{}\s,$]+\s+from\s+)?|export\s+(?:\*|\{[^}]*\})\s+from\s+)['"]([^'"]+)['"]/gm)].map(([, spec]) => new URL(spec, `https://site.invalid${file}`).pathname);
    importsOf.set(file, found);
  }
  return importsOf.get(file);
};
const preloadHtml = async (html) => {
  const entries = [...html.matchAll(/<(?:script type="module" src|link rel="modulepreload" href)="([^"]+)"/g)].map(([, src]) => src);
  const seen = new Set(entries);
  const queue = [...entries];
  const preloads = [];
  while (queue.length) {
    for (const dep of await staticImports(queue.shift())) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      preloads.push(dep);
      queue.push(dep);
    }
  }
  return html.replace('  </head>', preloads.map((dep) => `    <link rel="modulepreload" href="${dep}" />\n`).join('') + '  </head>');
};
for (const file of await readdir(out, { recursive: true })) {
  if (!file.endsWith('.html')) continue;
  const path = join(out, file);
  let html = await readFile(path, 'utf8');
  if (!html.includes('<!-- @nav -->')) continue;
  const name = file.split('\\').join('/');
  const here = name === 'index.html' ? '/' : name.endsWith('/index.html') ? '/' + name.slice(0, -'index.html'.length) : null;
  const marked = here ? nav.replace(`href="${here}">`, `href="${here}" aria-current="page">`) : nav;
  if (name === 'try/index.html') html = html.replace('<!-- @rule-count -->', String(AXE_RULES.length));
  // 변경 기록은 changes.json 한 벌에서 만들고, 지금 엔진의 버전은 core 의 package.json 에서 읽는다
  if (name === 'changelog/index.html') {
    const changes = JSON.parse(await readFile(join(root, 'frontend-vanilla-js', 'changelog', 'changes.json'), 'utf8'));
    const core = JSON.parse(await readFile(join(root, 'project', 'engine-typescript', 'core', 'package.json'), 'utf8'));
    if (changes[0].version !== core.version) throw new Error(`변경 기록의 맨 위 버전(${changes[0].version})이 엔진 버전(${core.version})과 다릅니다.`);
    html = html.replace('<!-- @engine-version -->', core.version).replace('<!-- @changes -->', renderChanges(changes));
  }
  // API 문서는 OpenAPI 원본 한 벌에서 만든다. 화면과 원본이 따로 적혀 어긋나는 일을 막는다
  if (name === 'developers/index.html') {
    const spec = JSON.parse(await readFile(join(root, 'frontend-vanilla-js', 'developers', 'openapi.json'), 'utf8'));
    html = html.replace('<!-- @api-version -->', spec.info.version).replace('<!-- @api-index -->', renderApiIndex(spec)).replace('<!-- @api-reference -->', renderApiReference(spec)).replace('<!-- @api-schemas -->', renderSchemas(spec));
  }
  html = shareHtml(authorHtml(gate(html.replace('<!-- @nav -->\n', marked).replace('<!-- @footer -->', footer))), here);
  if (here === '/' && naver) html = html.replace('  </head>', `    <meta name="naver-site-verification" content="${naver}" />\n  </head>`);
  if (login) {
    // 사용량 표시는 모든 페이지의 메뉴에 붙으므로 그 스타일도 빌드에서 한 번에 끼운다
    if (!html.includes('href="/lib/account.css"')) {
      html = html.replace('  </head>', '    <link rel="stylesheet" href="/lib/account.css" />\n  </head>');
    }
    // 서버를 부르는 페이지만 같은 출처로의 연결을 연다. 나머지는 'none' 그대로라 고른 파일이 서버로 갈 길이 없다
    if (html.includes('name="a11y-lens-api"')) html = html.replace("connect-src 'none'", "connect-src 'self'");
  }
  html = await preloadHtml(analyticsHtml(html, here));
  await writeFile(path, html);
}

// 검색 로봇에게 주는 안내. 대표 주소가 있을 때만 만든다. 서버 길과 본인 전용 화면은 훑지 않게 한다
if (origin) {
  indexed.sort((a, b) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
  await writeFile(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${indexed.map((path) => { const day = changedOn(path); return `  <url><loc>${origin}${path}</loc>${day ? `<lastmod>${day}</lastmod>` : ''}</url>`; }).join('\n')}\n</urlset>\n`);
  await writeFile(join(out, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\n${PRIVATE_PAGES.map((path) => `Disallow: ${path}\n`).join('')}\nSitemap: ${origin}/sitemap.xml\n${daum ? `#DaumWebMasterTool:${daum}\n` : ''}`);
  // API 문서 원본의 서버 주소도 대표 주소로 적는다. 원본 파일에는 같은 출처('/')로 두어 주소를 한 곳에서만 관리한다
  if (login) {
    const specPath = join(out, 'developers', 'openapi.json');
    const spec = JSON.parse(await readFile(specPath, 'utf8'));
    spec.servers = [{ url: origin, description: '운영 사이트. 화면과 같은 출처에서만 부릅니다' }];
    await writeFile(specPath, JSON.stringify(spec, null, 2) + '\n');
  }
}

// 체험 페이지의 엔진. core 의 빌드 산출물과 CLI 가 쓰는 axe-core 를 그대로 올린다 — 잣대를 한 벌로 유지한다
await mkdir(join(out, 'engine'), { recursive: true });
for (const name of await readdir(engine)) {
  if (name.endsWith('.js')) await cp(join(engine, name), join(out, 'engine', name));
}
const fromCli = createRequire(join(root, 'project', 'engine-typescript', 'cli', 'package.json'));
await cp(fromCli.resolve('axe-core/axe.min.js'), join(out, 'engine', 'axe.min.js'));

// 내려보내는 스크립트와 스타일에서 주석을 뺀다. 주석은 읽는 사람을 위한 것이고 한글이라 압축해도 잘 줄지 않는다.
// 스크립트는 TypeScript 의 출력기로 다시 적는다 — 문자열 · 정규식 안의 // 를 주석으로 잘못 지우지 않는다.
// import 는 쓰이지 않아 보여도 그대로 둔다(verbatimModuleSyntax). 불러오기만으로 일을 하는 모듈이 있다.
// axe-core 는 이미 줄인 파일이라 건드리지 않는다
const { default: ts } = await import('typescript');
const withoutComments = (name, source) => {
  if (name.endsWith('.css')) return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s+/gm, '');
  return ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true, removeComments: true, newLine: ts.NewLineKind.LineFeed } }).outputText;
};
const files = await readdir(out, { recursive: true });
await Promise.all(files.filter((file) => /\.(js|css)$/.test(file) && !file.endsWith('axe.min.js')).map(async (file) => {
  const path = join(out, file);
  await writeFile(path, withoutComments(file, await readFile(path, 'utf8')));
}));
let bytes = 0;
for (const file of files) {
  const info = await stat(join(out, file));
  if (info.isFile()) bytes += info.size;
}
console.log(`${out.slice(root.length)}: ${files.length}개 항목, ${bytes}바이트, 로그인 ${login ? '켬' : '끔'}`);

