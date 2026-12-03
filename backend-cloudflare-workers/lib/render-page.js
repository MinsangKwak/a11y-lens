'use strict';
// 스크립트가 그려야 본문이 나오는 문서인지 가리고, 그런 문서는 Cloudflare Browser Rendering 으로 그려 받는다.

import { checkUrl } from './guard.js';
import { LIMITS } from './plans.js';

const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const RAW_END = new Map(['script', 'style', 'noscript', 'template', 'title'].map((tag) => [tag, new RegExp('</' + tag + '\\s*>', 'gi')]));
const APP_ID = /^(?:root|app|app-root|__next|__nuxt|svelte|sveltekit)$/i;
const APP_HINT = /<app-root\b|\sid\s*=\s*["']?(?:root|app|__next|__nuxt|svelte)|\s(?:ng-version|data-reactroot|data-server-rendered|data-sveltekit-hydrate)\b/i;
const LANDMARK_HINT = /<main\b|\srole\s*=\s*["']?main\b/i;
const SCRIPT_TYPE = /^(?:module|(?:text|application)\/(?:java|ecma)script)$/i;
const MEDIA_OR_CONTROL = /^(?:img|svg|canvas|video|audio|iframe|button|textarea|select)$/;
const LOADING = /^(?:loading|please wait|로딩(?:\s*중)?|불러오는\s*중(?:입니다)?|잠시만\s*기다려\s*주세요)[\s.·…!]*$/i;
const LANDMARK = ':is(main,[role="main"]):not([hidden])';
const MOUNT = ':is(#root,#app,#app-root,#__next,#__nuxt,app-root)';
const ELEMENT = ':is(h1,h2,h3,p:not(:empty),li,article:not(:empty),label,button,a[href],input:not([type="hidden"]),textarea,select,img,svg,canvas,video):not([hidden])';
const SELECTOR = [
  LANDMARK + ' ' + ELEMENT,
  'body:not(:has(' + LANDMARK + ')) ' + MOUNT + ' ' + ELEMENT,
  'body:not(:has(' + LANDMARK + ',' + MOUNT + ')) ' + ELEMENT,
].join(',');
const ENVELOPE_BYTES = LIMITS.pageBytes * 2 + 4096;
const DEADLINE = 23000;

const ATTRIBUTES = {
  type: /\stype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
  id: /\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
};

function attribute(tag, name) {
  const found = tag.match(ATTRIBUTES[name]);
  return found ? (found[1] ?? found[2] ?? found[3]) : '';
}

// 스크립트·템플릿·대체 안내 안의 문자와 실제 본문을 구분한다.
function documentSignal(html, rendered, hashRoute = false) {
  const tags = /<!--|<!doctype\b[^>]*>|<(\/?)([a-z][\w:-]*)\b(?:[^>"'<]|"[^"]*"|'[^']*')*>/gi;
  const appHint = APP_HINT.test(html);
  const moduleHint = !rendered && /\stype\s*=\s*["']?module\b/i.test(html);
  const targetPriority = LANDMARK_HINT.test(html) ? 2 : appHint ? 1 : 0;
  let inBody = !/<body(?:\s|>)/i.test(html);
  let inHead = false;
  let scripts = false;
  let app = false;
  let priority = 0;
  let region = '';
  let regionDepth = 0;
  let control = false;
  let concealed = '';
  let concealedDepth = 0;
  let text = '';
  let end = 0;
  const recordText = (until) => {
    if (!inBody || inHead || concealed || (priority && !regionDepth) || text.length >= 160 || end >= until) return;
    const fragment = html.slice(end, until).trim().replace(/&nbsp;|&#160;/gi, ' ').trim();
    if (fragment) text = (text + ' ' + fragment.slice(0, 160)).trim();
  };
  for (let match; (match = tags.exec(html));) {
    recordText(match.index);
    if (text && !LOADING.test(text)) {
      if (rendered && priority >= targetPriority) return true;
      if (!rendered && !appHint && !moduleHint && !hashRoute && priority >= targetPriority) return false;
    }
    end = tags.lastIndex;
    if (match[0] === '<!--') {
      const close = html.indexOf('-->', end);
      end = tags.lastIndex = close < 0 ? html.length : close + 3;
      continue;
    }
    if (!match[2]) continue;
    const tag = match[2].toLowerCase();
    if (tag === 'head') inHead = !match[1];
    if (tag === 'body') { inHead = false; inBody = !match[1]; }
    if (match[1]) {
      if (tag === concealed && --concealedDepth === 0) concealed = '';
      if (tag === region && regionDepth) regionDepth -= 1;
      continue;
    }
    if (tag === 'script') {
      const type = attribute(match[0], 'type').split(';')[0].trim().toLowerCase();
      scripts ||= !type || SCRIPT_TYPE.test(type);
      if (!rendered && scripts && (app || type === 'module' || hashRoute)) return true;
    }
    const rawEnd = RAW_END.get(tag);
    if (rawEnd) {
      rawEnd.lastIndex = end;
      end = tags.lastIndex = rawEnd.test(html) ? rawEnd.lastIndex : html.length;
      continue;
    }
    if (inHead || !inBody) continue;
    if (tag === region && regionDepth) regionDepth += 1;
    if (concealed) {
      if (concealed === tag) concealedDepth += 1;
      continue;
    }
    if (/\shidden(?=[\s=/>])|\sstyle\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(match[0])) {
      if (!VOID.has(tag)) { concealed = tag; concealedDepth = 1; }
      continue;
    }
    const mount = appHint && (tag === 'app-root' || APP_ID.test(attribute(match[0], 'id')) || /\s(?:ng-version|data-reactroot|data-server-rendered|data-sveltekit-hydrate)(?:[\s=>])/.test(match[0]));
    app ||= mount;
    if (!rendered && scripts && app) return true;
    // 내비게이션이 먼저 보이는 앱에서는 main, 앱 컨테이너, 본문 순으로 준비 상태를 판단한다.
    const nextPriority = tag === 'main' || /\srole\s*=\s*(?:"main"|'main'|main(?=[\s>]))/i.test(match[0]) ? 2 : mount ? 1 : 0;
    if (nextPriority > priority || (nextPriority && nextPriority === priority && !regionDepth)) {
      if (nextPriority > priority) { text = ''; control = false; }
      priority = nextPriority;
      region = tag;
      regionDepth = 1;
    }
    if ((!priority || regionDepth) && !control) {
      control = MEDIA_OR_CONTROL.test(tag) || (tag === 'input' && attribute(match[0], 'type').toLowerCase() !== 'hidden') || (tag === 'a' && /\shref\s*=/i.test(match[0]));
    }
  }
  recordText(html.length);
  const ready = !LOADING.test(text) && (Boolean(text) || control);
  return rendered ? ready : scripts && (app || !ready || hashRoute);
}

export function needsBrowser(html, route) {
  if (!/<script\b/i.test(html)) return false;
  const hasFragment = route instanceof URL ? Boolean(route.hash) : String(route ?? '').includes('#');
  return documentSignal(html, false, hasFragment);
}

function renderError(status, detail = '') {
  if (status === 429 || /rate limit|too many requests|quota|browser time limit/i.test(detail)) return 'render-busy';
  if ([408, 504, 524].includes(status) || /timed?\s*out|timeout/i.test(detail)) return 'render-timeout';
  return status === 422 ? 'render-incomplete' : 'render-unavailable';
}

async function readBounded(response, signal) {
  if (!response.body) throw new Error('render-unavailable');
  const reader = response.body.getReader();
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  try {
    if (Number(response.headers.get('content-length')) > ENVELOPE_BYTES) throw new Error('size');
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > ENVELOPE_BYTES) throw new Error('size');
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export async function renderPublicPage(binding, url) {
  const checked = checkUrl(String(url));
  if (!checked.ok || typeof binding?.quickAction !== 'function') return { ok: false, reason: 'render-unavailable' };
  const target = checked.url;
  const origin = target.origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const abort = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error('render-timeout'));
    }, DEADLINE);
  });
  const capture = async () => {
    const response = await binding.quickAction('content', {
      url: target.href,
      allowRequestPattern: ['^' + origin + '/'],
      rejectResourceTypes: ['image', 'media', 'font', 'texttrack', 'prefetch', 'eventsource', 'websocket', 'manifest', 'signedexchange', 'ping', 'cspviolationreport', 'other'],
      gotoOptions: { waitUntil: 'networkidle2', timeout: 10000 },
      waitForSelector: { selector: SELECTOR, timeout: 5000 },
      waitForTimeout: 400,
      actionTimeout: 18500,
      bestAttempt: true,
      cacheTTL: 0,
    });
    if (abort.signal.aborted || [408, 429, 504, 524].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, reason: renderError(response.status) };
    }
    const raw = await readBounded(response, abort.signal);
    let envelope;
    try { envelope = JSON.parse(raw); } catch { return { ok: false, reason: renderError(response.status) }; }
    if (!response.ok || envelope?.success !== true || typeof envelope.result !== 'string') {
      const message = Array.isArray(envelope?.errors) ? envelope.errors.slice(0, 4).map((entry) => String(entry?.message ?? '').slice(0, 300)).join(' ') : '';
      return { ok: false, reason: renderError(response.status, message) };
    }
    const final = envelope.meta?.finalUrl ? new URL(envelope.meta.finalUrl) : target;
    if (final.origin !== target.origin || final.username || final.password || (envelope.meta?.status && (envelope.meta.status < 200 || envelope.meta.status >= 400)) || envelope.meta?.headers?.['cf-mitigated'] === 'challenge') {
      return { ok: false, reason: 'render-incomplete' };
    }
    const html = envelope.result;
    if (/<title[^>]*>\s*(?:Just a moment|잠시만 기다려 주세요)[. …]*<\/title>/i.test(html) && /\/cdn-cgi\/challenge-platform\/|\bid=["']challenge-(?:stage|running)["']/i.test(html)) {
      return { ok: false, reason: 'render-incomplete' };
    }
    // UTF-8 바이트 수는 글자 수보다 작지 않다. 글자 수로 먼저 걸러 큰 문서를 바이트로 바꾸지 않는다
    if (html.length > LIMITS.pageBytes) return { ok: false, reason: 'size' };
    const bytes = new TextEncoder().encode(html);
    if (bytes.length > LIMITS.pageBytes) return { ok: false, reason: 'size' };
    if (!/<body\b/i.test(html) || !documentSignal(html, true)) return { ok: false, reason: 'render-incomplete' };
    return { ok: true, bytes, finalUrl: final.href };
  };
  try {
    return await Promise.race([capture(), timeout]);
  } catch (error) {
    return { ok: false, reason: error?.message === 'size' ? 'size' : renderError(error?.status, error?.message) };
  } finally {
    clearTimeout(timer);
  }
}
