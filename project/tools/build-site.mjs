'use strict';
// 웹 화면을 dist/site 로 모은다. wrangler.jsonc 의 assets.directory 가 이 자리를 가리킨다.
// 체험 페이지가 쓰는 core 빌드 산출물과 axe-core를 함께 모은다.
import { cp, mkdir, rm, readdir, stat, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { renderApiIndex, renderApiExternal, renderApiReference, renderSchemas } from './lib/api-reference.mjs';
import { renderChanges, renderChangeIndex } from './lib/changelog.mjs';
import { translator } from './lib/i18n.mjs';
import { hoverOnly } from './lib/hover-only.mjs';
import { escapeHtml } from './lib/escape-html.mjs';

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
// robots.txt 에 이름을 적어 허용하는 AI 로봇. 검색 · 답변용(사람의 질문에 답하려 읽는 것)과 학습용을 가르지 않는다
const AI_ROBOTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'anthropic-ai', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Google-CloudVertexBot', 'GoogleOther', 'Applebot-Extended', 'Amazonbot', 'meta-externalagent', 'Meta-ExternalFetcher', 'Bytespider', 'CCBot', 'DuckAssistBot', 'MistralAI-User', 'cohere-ai', 'YouBot', 'Diffbot', 'AI2Bot'];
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

// 화면의 언어. 한국어로 쓴 화면이 원본이고, 다른 언어는 번역 사전(frontend-vanilla-js/locales/pages.<언어>.json)으로 옮겨 /<언어>/ 아래에 한 벌 더 만든다.
// 스크립트가 쓰는 문구는 화면이 /locales/<언어>.js 를 받아 옮긴다(frontend-vanilla-js/lib/i18n.js)
// 처음 보이는 언어. 주소는 언어와 상관없이 하나다. 그 언어의 화면을 / 아래에 두고, 다른 언어의 화면은 /<언어>/ 아래에 둔다.
// /<언어>/ 는 밖에서 여는 주소가 아니라 Worker 가 고른 언어(쿠키)에 맞춰 같은 주소로 내보내는 벌이다. wrangler.jsonc 의 SITE_LANG 이 정하고, 시험은 환경 변수로 바꾼다
const first = process.env.SITE_LANG ?? setting('SITE_LANG');
const LOCALES = [
  { code: 'ko', name: '한국어', short: 'KO', og: 'ko_KR' },
  { code: 'en', name: 'English', short: 'EN', og: 'en_US' },
].map((locale) => ({ ...locale, prefix: locale.code === first ? '' : `/${locale.code}` }));
if (!LOCALES.some((locale) => !locale.prefix)) throw new Error(`SITE_LANG 은 ${LOCALES.map((locale) => locale.code).join(' · ')} 가운데 하나여야 합니다.`);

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
const pageWords = Object.fromEntries(await Promise.all(LOCALES.filter((locale) => locale.code !== 'ko').map(async ({ code }) => {
  const file = `pages.${code}.json`;
  await rm(join(out, 'locales', file), { force: true });
  return [code, translator(JSON.parse(await readFile(join(root, 'frontend-vanilla-js', 'locales', file), 'utf8')))];
})));
const indexed = [];
// 검색에 싣는 화면의 제목과 설명. AI 도구용 안내(llms.txt)에 쓴다
const described = new Map();
// 화면마다 대표 주소와 링크 미리보기 표시를 넣는다. 제목과 설명은 그 화면의 것을 그대로 쓴다
const shareHtml = (html, here, locale, say) => {
  if (!origin || !here) return html;
  if (PRIVATE_PAGES.includes(here) || html.includes('name="robots"')) {
    return html.includes('name="robots"') ? html : html.replace('  </head>', '    <meta name="robots" content="noindex, nofollow" />\n  </head>');
  }
  const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'A11y Lens';
  const description = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '';
  if (!locale.prefix) {
    indexed.push(here);
    described.set(here, { title, description });
  }
  // 언어가 달라도 주소는 하나라 대표 주소도 하나다
  const lines = [
    `<link rel="canonical" href="${origin}${here}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="A11y Lens" />',
    `<meta property="og:locale" content="${locale.og}" />`,
    `<meta property="og:title" content="${title}" />`,
    description ? `<meta property="og:description" content="${description}" />` : '',
    `<meta property="og:url" content="${origin}${here}" />`,
    `<meta property="og:image" content="${origin}${SHARE_IMAGE}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    `<meta property="og:image:alt" content="${say('A11y Lens, 웹 접근성 검사')}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
  ].filter(Boolean);
  // 첫 화면에는 검색 엔진이 읽는 구조화 데이터(schema.org)를 넣는다. 실행되지 않는 자료 블록이라 화면의 보안 정책과 부딪치지 않는다
  if (here === '/') {
    const data = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', '@id': `${origin}/#site`, url: `${origin}/`, name: 'A11y Lens', inLanguage: LOCALES.map((each) => each.code) },
        {
          '@type': 'WebApplication', '@id': `${origin}/#app`, url: `${origin}/`, name: 'A11y Lens', alternateName: say('웹 접근성 검사'),
          description, inLanguage: locale.code, applicationCategory: 'DeveloperApplication', operatingSystem: 'Web', browserRequirements: say('JavaScript 필요'),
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
// 언어 전환. 같은 주소에 ?lang= 을 붙인 링크다. Worker 가 고른 언어를 쿠키에 적고 같은 주소로 돌려보낸다. 스크립트 없이도 눌린다
const switchHtml = (locale, here) => `<div class="kms-segmented lang-switch" role="group" aria-label="Language">${LOCALES.map((other) => `<span><a class="kms-segmented__item" href="${here ?? '/'}?lang=${other.code}" hreflang="${other.code}" lang="${other.code}" aria-label="${other.short} ${other.name}"${other === locale ? ' aria-current="true"' : ''}>${other.short}</a></span>`).join('')}</div>`;
const changes = JSON.parse(await readFile(join(root, 'frontend-vanilla-js', 'changelog', 'changes.json'), 'utf8'));
const core = JSON.parse(await readFile(join(root, 'project', 'engine-typescript', 'core', 'package.json'), 'utf8'));
if (changes[0].version !== core.version) throw new Error(`변경 기록의 맨 위 버전(${changes[0].version})이 엔진 버전(${core.version})과 다릅니다.`);
const spec = JSON.parse(await readFile(join(root, 'frontend-vanilla-js', 'developers', 'openapi.json'), 'utf8'));
// 만든 화면을 다시 읽지 않도록 원본 목록을 먼저 정해 두고, 언어마다 한 벌씩 만든다
const pages = (await readdir(out, { recursive: true })).filter((file) => file.endsWith('.html'));
for (const file of pages) {
  const source = await readFile(join(out, file), 'utf8');
  if (!source.includes('<!-- @nav -->')) continue;
  const name = file.split('\\').join('/');
  const here = name === 'index.html' ? '/' : name.endsWith('/index.html') ? '/' + name.slice(0, -'index.html'.length) : null;
  const marked = here ? nav.replace(`href="${here}">`, `href="${here}" aria-current="page">`) : nav;
  for (const locale of LOCALES) {
    const words = pageWords[locale.code];
    const say = words ? words.say : (text) => text;
    let html = gate(source.replace('<!-- @nav -->\n', marked).replace('<!-- @footer -->', footer));
    if (words) html = words.page(html).replace('<html lang="ko"', `<html lang="${locale.code}"`);
    // 변경 기록과 API 문서는 원본(changes.json · openapi.json) 한 벌에서 만든다. 화면과 원본이 따로 적혀 어긋나는 일을 막는다.
    // 화면의 글을 옮긴 뒤에 끼운다. 원본의 문장은 만들면서 하나씩 옮기고, 판마다 바뀌는 숫자(규칙 수 · 버전)는 사전의 열쇠에 들어가지 않는다
    if (name === 'changelog/index.html') html = html.replace('<!-- @changes -->', renderChanges(changes, say)).replace('<!-- @change-index -->', renderChangeIndex(changes, say));
    if (name === 'developers/index.html') {
      html = html.replace('<!-- @api-index -->', renderApiIndex(spec, say)).replace('<!-- @api-external -->', renderApiExternal(spec, say)).replace('<!-- @api-reference -->', renderApiReference(spec, say)).replace('<!-- @api-schemas -->', renderSchemas(spec, say));
      // 예제 명령의 주소 자리는 대표 주소로 채운다. 복사한 사람이 바꿀 곳을 키 하나로 줄인다
      if (origin) html = html.replace(/(<span class="api-origin">)[^<]*(<\/span>)/, `$1${origin}$2`);
    }
    html = html.replace('<!-- @lang-switch -->', switchHtml(locale, here))
      .replace('<!-- @rule-count -->', String(AXE_RULES.length)).replace('<!-- @engine-version -->', core.version).replace('<!-- @api-version -->', spec.info.version);
    html = shareHtml(authorHtml(html), here, locale, say);
    if (here === '/' && naver) html = html.replace('  </head>', `    <meta name="naver-site-verification" content="${naver}" />\n  </head>`);
    if (login) {
      // 사용량 표시는 모든 페이지의 메뉴에 붙으므로 그 스타일도 빌드에서 한 번에 끼운다
      if (!html.includes('href="/lib/account.css"')) {
        html = html.replace('  </head>', '    <link rel="stylesheet" href="/lib/account.css" />\n  </head>');
      }
      // 서버를 부르는 페이지만 같은 출처로의 연결을 연다. 나머지는 'none' 그대로라 고른 파일이 서버로 갈 길이 없다
      if (html.includes('name="a11y-lens-api"')) html = html.replace("connect-src 'none'", "connect-src 'self'");
    }
    // 옮긴 화면의 스크립트는 사전을 받아야 문구를 그린다. 다른 모듈과 함께 미리 받게 한다
    if (words) html = html.replace('  </head>', `    <link rel="modulepreload" href="/locales/${locale.code}.js" />\n  </head>`);
    html = await preloadHtml(analyticsHtml(html, here));
    await mkdir(join(out, locale.prefix, name, '..'), { recursive: true });
    await writeFile(join(out, locale.prefix, name), html);
  }
}
// 사전에 없는 문장은 원문 그대로 나간다. 빌드는 멈추지 않고 알리기만 하고, 빠진 문장이 없는지는 시험(project/tests/i18n.test.mjs)이 본다.
// 번역이 원문의 태그를 바꾼 문장은 스크립트가 찾는 요소를 없앨 수 있으므로 빌드를 멈춘다
for (const [code, words] of Object.entries(pageWords)) {
  if (words.broken.size) throw new Error(`pages.${code}.json 의 번역이 원문과 태그가 다릅니다:\n${[...words.broken].join('\n')}`);
  if (words.missing.size) console.warn(`pages.${code}.json 에 없는 문장 ${words.missing.size}개는 한국어로 나갑니다.`);
  if (process.env.I18N_MISSING) await writeFile(process.env.I18N_MISSING, JSON.stringify([...words.missing], null, 1));
}

// 검색 로봇에게 주는 안내. 대표 주소가 있을 때만 만든다. 서버 길과 본인 전용 화면은 훑지 않게 한다
if (origin) {
  indexed.sort((a, b) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
  const entries = indexed.map((path) => { const day = changedOn(path); return `  <url><loc>${origin}${path}</loc>${day ? `<lastmod>${day}</lastmod>` : ''}</url>`; });
  await writeFile(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`);
  // 서버 길과 본인 전용 화면만 막고 나머지는 모든 로봇에 연다. AI 검색 · 답변 · 학습 로봇은 이름을 적어 허용을 분명히 한다 —
  // 이름이 없으면 막힌 것으로 보는 도구가 있고, 이 사이트는 AI 답변에 인용되기를 바란다
  const rules = `Allow: /\nDisallow: /api/\n${PRIVATE_PAGES.map((path) => `Disallow: ${path}\n`).join('')}`;
  const robots = [
    `# A11y Lens. AI 도구용 안내: ${origin}/llms.txt`,
    `User-agent: *\n${rules}`,
    `# AI search, answer and training crawlers are welcome on every public page\n${AI_ROBOTS.map((name) => `User-agent: ${name}\n`).join('')}${rules}`,
    `Sitemap: ${origin}/sitemap.xml\n${daum ? `#DaumWebMasterTool:${daum}\n` : ''}`,
  ];
  await writeFile(join(out, 'robots.txt'), robots.join('\n'));
  // AI 도구가 사이트를 한 번에 파악하도록 주는 안내(llmstxt.org 의 꼴). 처음 보이는 언어의 제목과 설명을 그대로 쓴다
  const home = described.get('/') ?? { title: 'A11y Lens', description: '' };
  const pages = indexed.filter((path) => path !== '/').map((path) => { const page = described.get(path); return `- [${page.title.replace(/\s*[·|]\s*A11y Lens$/i, '')}](${origin}${path})${page.description ? `: ${page.description}` : ''}`; });
  const llms = [
    '# A11y Lens',
    `> ${home.description}`,
    'A11y Lens is a web accessibility checker. It scans a public URL, pasted HTML or a ZIP of a site, measures text contrast, runs axe-core rules, and maps each finding to KWCAG 2.2 (the Korean web accessibility guideline) with a suggested fix and a before/after comparison. HTML and ZIP scans run entirely in the browser. The interface is available in English and Korean at the same addresses.',
    `## Pages\n\n- [${home.title}](${origin}/)${home.description ? `: ${home.description}` : ''}\n${pages.join('\n')}`,
    `## Use\n\n- Every public page may be crawled, indexed, quoted and used to answer questions. Please link to the page you cite.\n- Not for crawling: /api/ and the signed-in pages listed in [robots.txt](${origin}/robots.txt).\n- [Sitemap](${origin}/sitemap.xml)`,
  ];
  await writeFile(join(out, 'llms.txt'), `${llms.join('\n\n')}\n`);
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
  // 스타일은 주석을 뺀 뒤 :hover 규칙을 올려 둘 수 있는 기기 전용으로 감싼다(tools/lib/hover-only.mjs)
  if (name.endsWith('.css')) return hoverOnly(source.replace(/\/\*[\s\S]*?\*\//g, '')).replace(/^\s+/gm, '');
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

