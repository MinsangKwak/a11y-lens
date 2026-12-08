'use strict';
// 빌드한 페이지와 Worker 를 한 포트에서 띄운다. 시험과 손으로 열어 보는 데 쓴다.
// Worker 는 표준 Request · Response 만 쓰므로 node 에서 그대로 돈다 — wrangler 를 내려받지 않아도 된다.
// 바깥으로 나가는 요청(Supabase · DNS · 검사 대상)은 넘겨받은 fetch 가 대신한다. 시험은 여기에 가짜를 끼운다
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { handle } from '../../backend-cloudflare-workers/index.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

export const serve = async ({ root, env = {}, fetch: outbound = fetch }) => {
  // 자산 바인딩의 흉내. 없는 주소에는 가장 가까운 폴더의 404 페이지를 준다(wrangler.jsonc 의 not_found_handling). 다른 언어의 주소는 /en/404.html · /ko/404.html 을 받는다
  const assets = {
    fetch: async (request) => {
      let path = normalize(decodeURIComponent(new URL(request.url).pathname)).replace(/^(\.\.[/\\])+/, '');
      if (path.endsWith('/')) path += 'index.html';
      try {
        return new Response(await readFile(join(root, path)), { headers: { 'content-type': TYPES[extname(path)] || 'application/octet-stream' } });
      } catch {
        const page = await readFile(join(root, /^[/\\]?(en|ko)[/\\]/.exec(path)?.[1] ?? '', '404.html')).catch(() => '');
        return new Response(page, { status: 404, headers: { 'content-type': TYPES['.html'] } });
      }
    },
  };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    const request = new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
    });
    try {
      const response = await handle(request, { ...env, ASSETS: assets }, { fetch: outbound });
      res.statusCode = response.status;
      for (const [name, value] of response.headers) if (name !== 'set-cookie') res.setHeader(name, value);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) res.setHeader('set-cookie', cookies);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      // 크기 제한에 걸린 본문은 중간에 끊긴다. 받는 쪽이 실패로 알도록 연결을 닫는다
      res.destroy();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { server, base: `http://localhost:${server.address().port}` };
};

// 직접 실행하면 기본 빌드를 연다. 로그인은 꺼진 채다 — 켜려면 가짜든 진짜든 Supabase 가 필요하다
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const buildPreview = process.argv.includes('--build');
  const directory = buildPreview ? 'site-local' : 'site';
  if (buildPreview) {
    process.env.SITE_LOGIN = 'off';
    process.env.SITE_OUT = directory;
    await import('./build-site.mjs');
  }
  const { base } = await serve({ root: join(import.meta.dirname, '..', '..', 'dist', directory) });
  console.log(base);
}
