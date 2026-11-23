'use strict';
// 서버가 대신 가져올 주소를 거른다. 이 서버는 남이 준 주소로 요청을 보내므로 내부망을 찌르는 통로(SSRF)가 될 수 있다.
// 판단은 전부 순수 함수로 둔다 — 네트워크 없이 경계를 시험할 수 있어야 한다

import { LIMITS } from './plans.js';

// 공인 DNS 에 없거나 내부망에서만 쓰는 이름. 점 없는 한 낱말 이름(intranet, router)도 내부 이름이다
const INTERNAL_SUFFIX = ['.localhost', '.local', '.internal', '.lan', '.intranet', '.corp', '.home', '.home.arpa', '.test', '.invalid', '.onion'];

const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

// 주소 한 건을 걸러 URL 객체로 돌려준다. new URL 이 0x7f.1 · 2130706433 같은 변형을 점 네 개 꼴로 펴 주므로 그 뒤에 본다
export const checkUrl = (raw, selfHost) => {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > LIMITS.urlLength) return { ok: false, reason: 'invalid' };
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  // 주소에 계정을 넣어 보내면 그 비밀번호가 이 서버를 거친다. 받지 않는다
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  // 기본 포트만 받는다. 다른 포트는 관리 화면·내부 서비스를 훑는 데 쓰인다
  if (url.port) return { ok: false, reason: 'port' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  // 숫자 주소는 공인이어도 받지 않는다. 사이트는 이름으로 열리고, 숫자 주소를 허용하면 걸러야 할 대역만 늘어난다
  if (V4.test(host) || host.startsWith('[')) return { ok: false, reason: 'ip' };
  if (!host.includes('.') || INTERNAL_SUFFIX.some((s) => host === s.slice(1) || host.endsWith(s))) return { ok: false, reason: 'internal' };
  // 자기 자신을 부르면 요청이 돌고 돈다
  if (selfHost && host === selfHost.toLowerCase()) return { ok: false, reason: 'self' };
  return { ok: true, url };
};

// 사설 · 루프백 · 링크 로컬 · 문서용 · 멀티캐스트 대역이 아니어야 공인 주소다
export const isPublicV4 = (text) => {
  const m = V4.exec(text);
  if (!m) return false;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if ([a, b, c, Number(m[4])].some((n) => n > 255)) return false;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  // 169.254.169.254 는 클라우드의 메타데이터 주소다. SSRF 가 가장 먼저 노리는 자리다
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
};

// IPv6 글자를 16비트 여덟 묶음으로 편다. 못 읽으면 null — 못 읽은 주소는 공인으로 보지 않는다
const expandV6 = (text) => {
  let s = text.toLowerCase().split('%')[0];
  // 끝이 점 네 개 꼴이면(::ffff:10.0.0.1) 두 묶음으로 바꾼다
  const tail = s.slice(s.lastIndexOf(':') + 1);
  if (tail.includes('.')) {
    const m = V4.exec(tail);
    if (!m || m.slice(1).some((n) => Number(n) > 255)) return null;
    const hex = (hi, lo) => ((Number(hi) << 8) | Number(lo)).toString(16);
    s = s.slice(0, s.lastIndexOf(':') + 1) + hex(m[1], m[2]) + ':' + hex(m[3], m[4]);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const gap = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : gap < 1) return null;
  const parts = [...head, ...Array(halves.length === 2 ? gap : 0).fill('0'), ...rest];
  if (parts.some((p) => !/^[0-9a-f]{1,4}$/.test(p))) return null;
  return parts.map((p) => parseInt(p, 16));
};

export const isPublicV6 = (text) => {
  const p = expandV6(text);
  if (!p) return false;
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  // IPv4 를 품은 주소는 속의 IPv4 로 판단한다. 겉만 보면 ::ffff:127.0.0.1 이 통과한다
  if (p.slice(0, 5).every((n) => n === 0) && p[5] === 0xffff) return isPublicV4(v4(p[6], p[7]));
  if (p[0] === 0x64 && p[1] === 0xff9b && p.slice(2, 6).every((n) => n === 0)) return isPublicV4(v4(p[6], p[7]));
  if (p[0] === 0x2002) return isPublicV4(v4(p[1], p[2]));
  // 인터넷에 배정된 대역은 2000::/3 하나다. 막을 대역을 나열하지 않고 이 안만 받는다 —
  // 루프백(::1) · 사설(fc00::/7) · 링크 로컬(fe80::/10) · 멀티캐스트(ff00::/8)가 전부 밖에 있다
  if ((p[0] & 0xe000) !== 0x2000) return false;
  // 그 안의 문서용(2001:db8::/32 · 3fff::/20)과 터널(2001::/32)은 뺀다
  if (p[0] === 0x2001 && (p[1] === 0x0db8 || p[1] === 0)) return false;
  if ((p[0] & 0xfff0) === 0x3ff0) return false;
  return true;
};

// DNS 응답(JSON 꼴)의 주소가 전부 공인인지 본다. 하나라도 내부를 가리키면 막는다 —
// 공인 주소와 내부 주소를 섞어 답하는 이름으로 검사를 통과한 뒤 내부로 붙는 수법이 있다
export const judgeAnswers = (answers) => {
  const addresses = answers.filter((a) => a && (a.type === 1 || a.type === 28));
  if (!addresses.length) return { ok: false, reason: 'unresolved' };
  for (const a of addresses) {
    const fine = a.type === 1 ? isPublicV4(String(a.data)) : isPublicV6(String(a.data));
    if (!fine) return { ok: false, reason: 'private' };
  }
  return { ok: true };
};
