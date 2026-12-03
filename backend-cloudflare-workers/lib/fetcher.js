'use strict';
// 걸러 낸 주소에서 문서를 받아 온다. 리다이렉트는 따라가기 전에 한 걸음마다 다시 거른다 —
// 공인 주소로 통과한 뒤 내부 주소로 돌려보내는 응답이 SSRF 의 흔한 길이다

import { checkUrl, judgeAnswers } from './guard.js';
import { LIMITS } from './plans.js';

const DOH = 'https://cloudflare-dns.com/dns-query';

const ACCEPT = { page: 'text/html,application/xhtml+xml', style: 'text/css', sitemap: 'application/xml,text/xml' };
const TYPES = { page: ['text/html', 'application/xhtml+xml'], style: ['text/css'], sitemap: ['application/xml', 'text/xml'] };

// 이름이 가리키는 주소를 직접 물어 본다. fetch 는 어디로 붙었는지 알려 주지 않는다.
// 물어본 뒤 답이 바뀌는 틈(DNS 리바인딩)은 남는다 — project/docs/DEPLOY.md 의 한계에 적는다
const resolvePublic = async (host, fetch, seen, signal) => {
  if (seen.has(host)) return seen.get(host);
  let verdict;
  try {
    // A 와 AAAA 를 함께 묻는다. 하나씩 물으면 이름마다 왕복이 한 번 더 든다
    const answers = (await Promise.all(['A', 'AAAA'].map(async (type) => {
      const res = await fetch(`${DOH}?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal });
      if (!res.ok) throw new Error('dns');
      const body = await res.json();
      // 0 은 정상, 3 은 없는 이름이다. 그 밖의 실패는 판단할 수 없으므로 막는다
      if (body.Status !== 0 && body.Status !== 3) throw new Error('dns');
      return body.Answer ?? [];
    }))).flat();
    verdict = judgeAnswers(answers);
  } catch {
    // 확인하지 못한 주소로는 보내지 않는다
    verdict = { ok: false, reason: 'dns' };
  }
  seen.set(host, verdict);
  return verdict;
};

// 정해 둔 크기를 넘으면 흐름을 끊는다. 본문을 다 받아 놓고 재면 이미 메모리를 쓴 뒤다
const capped = (body, cap, signal, done) => {
  let total = 0;
  const stream = new TransformStream({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > cap) {
        controller.error(new Error('size'));
        return;
      }
      controller.enqueue(chunk);
    },
  });
  body.pipeTo(stream.writable, { signal }).then(done, done);
  return stream.readable;
};

// kind: 'page' | 'style' | 'sitemap'. 성공하면 { ok, body, finalUrl, charset }, 실패하면 { ok: false, reason, status? }
export const fetchPublic = async (raw, kind, selfHost, fetch) => {
  const cap = kind === 'page' ? LIMITS.pageBytes : LIMITS.styleBytes;
  const seen = new Map();
  const abort = new AbortController();
  // 머리글뿐 아니라 본문을 다 받을 때까지 한 시계로 잰다. 한 바이트씩 흘리며 붙잡아 두는 서버가 있다
  const timer = setTimeout(() => abort.abort(), LIMITS.timeoutMs);
  const stop = () => clearTimeout(timer);
  const fail = (reason, status) => {
    stop();
    abort.abort();
    return { ok: false, reason, ...(status ? { status } : {}) };
  };

  let target = raw;
  for (let hop = 0; hop <= LIMITS.redirects; hop += 1) {
    const checked = checkUrl(target, selfHost);
    if (!checked.ok) return fail(checked.reason);
    const resolved = await resolvePublic(checked.url.hostname, fetch, seen, abort.signal);
    if (!resolved.ok) return fail(abort.signal.aborted ? 'timeout' : resolved.reason);

    let res;
    try {
      res = await fetch(checked.url.href.split('#', 1)[0], {
        redirect: 'manual',
        signal: abort.signal,
        // 쿠키·인증은 보내지 않는다. 로그인한 화면이 아니라 누구에게나 보이는 화면을 잰다
        headers: { accept: ACCEPT[kind], 'user-agent': `a11y-lens-web/1 (+https://${selfHost}/guide/)` },
      });
    } catch {
      return fail(abort.signal.aborted ? 'timeout' : 'network');
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) return fail('status', res.status);
      try {
        target = new URL(location, checked.url).href;
      } catch {
        return fail('invalid');
      }
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return fail('status', res.status);
    }
    const [type, ...params] = (res.headers.get('content-type') ?? '').toLowerCase().split(';').map((s) => s.trim());
    if (!TYPES[kind].includes(type)) {
      await res.body?.cancel().catch(() => {});
      return fail('type');
    }
    if (Number(res.headers.get('content-length')) > cap || !res.body) {
      await res.body?.cancel().catch(() => {});
      return fail(res.body ? 'size' : 'network');
    }
    const charset = params.find((p) => p.startsWith('charset='))?.slice(8).replace(/["']/g, '') ?? '';
    return { ok: true, body: capped(res.body, cap, abort.signal, stop), finalUrl: checked.url.href, charset: /^[\w.:-]{1,40}$/.test(charset) ? charset : '' };
  }
  return fail('redirects');
};
