'use strict';
import { t } from './i18n.js';
// 서버를 거치는 기능(주소 검사 · 사용량)의 규칙. 화면 없이 시험할 수 있게 순수 함수만 둔다

// 하루 한도는 한국 시간 자정에 바뀐다(backend-cloudflare-workers/supabase/web.sql 의 web_today 와 같은 기준)
export const todayKst = (now = new Date()) => new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);

// 서버 응답을 이 브라우저에 남길 모양으로 줄인다. 신원(이메일)은 남기지 않는다 — 숫자만 둔다
export const toCache = (me, today) => {
  if (!me?.configured || !me.user || !me.status) return { signedIn: false, day: today };
  const s = me.status;
  return { signedIn: true, day: today, plan: s.plan, used: s.used, daily: s.daily, bonus: s.bonus, stored: s.stored, storedLimit: s.storedLimit };
};

// 서버를 부르지 못하는 페이지는 남겨 둔 값을 보여 준다. 날이 바뀌었으면 오늘 쓴 횟수는 0 이다
export const usageView = (cache, today) => {
  if (!cache?.signedIn) return { signedIn: false };
  const used = cache.day === today ? cache.used : 0;
  return {
    signedIn: true,
    plan: cache.plan,
    used,
    daily: cache.daily,
    left: Math.max(0, cache.daily - used) + cache.bonus,
    bonus: cache.bonus,
    stored: cache.stored,
    storedLimit: cache.storedLimit,
  };
};

export const ratio = (value, max) => (max > 0 ? Math.max(0, Math.min(1, value / max)) : 1);

const BLOCKED = {
  invalid: t('주소를 읽지 못했습니다. https:// 로 시작하는 전체 주소를 넣어 주세요.'),
  scheme: t('http 와 https 주소만 검사합니다.'),
  credentials: t('계정이 들어 있는 주소는 받지 않습니다. 아이디와 비밀번호를 뺀 주소를 넣어 주세요.'),
  port: t('포트를 지정한 주소는 검사하지 않습니다.'),
  ip: t('숫자로 된 주소는 검사하지 않습니다. 사이트 이름으로 된 주소를 넣어 주세요.'),
  internal: t('내부망에서만 열리는 이름입니다. 공개된 사이트만 검사합니다.'),
  self: t('이 사이트 자신은 주소 검사 대상이 아닙니다.'),
};

const FETCH = {
  unresolved: t('그 이름의 사이트를 찾지 못했습니다. 주소를 다시 확인해 주세요.'),
  private: t('내부 주소를 가리키는 이름이라 막았습니다. 공개된 사이트만 검사합니다.'),
  dns: t('주소를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'),
  timeout: t('사이트가 10초 안에 답하지 않았습니다.'),
  network: t('사이트에 연결하지 못했습니다.'),
  type: t('HTML 문서가 아닙니다. 화면이 열리는 주소를 넣어 주세요.'),
  size: t('문서가 2MB 를 넘어 받지 않았습니다.'),
  redirects: t('다른 주소로 세 번 넘게 넘겨져 멈췄습니다.'),
  'render-busy': t('화면을 그리는 브라우저의 사용량 한도에 도달했습니다. 잠시 뒤 같은 주소로 다시 시도해 주세요.'),
  'render-timeout': t('제한 시간 안에 화면이 준비되지 않았습니다. 잠시 뒤 같은 주소로 다시 시도해 주세요.'),
  'render-unavailable': t('현재 클라우드 브라우저를 사용할 수 없습니다. 잠시 뒤 같은 주소로 다시 시도해 주세요.'),
  'render-incomplete': t('클라우드 브라우저에서 검사할 본문을 확인하지 못했습니다. 공개된 화면의 주소인지 확인해 주세요.'),
  invalid: t('사이트가 넘겨준 주소를 읽지 못했습니다.'),
  'sitemap-type': t('사이트맵(XML)을 찾지 못했습니다. sitemap.xml 의 전체 주소를 넣어 주세요.'),
  'sitemap-index': t('여러 사이트맵을 묶은 색인입니다. 그 안의 사이트맵 주소 하나를 직접 넣어 주세요.'),
  'sitemap-empty': t('사이트맵에서 같은 사이트의 페이지 주소를 찾지 못했습니다.'),
};

// 실패를 고칠 수 있는 말로 바꾼다. 서버는 이유의 이름만 주고 문장은 여기서 정한다
export const failureText = (status, body) => {
  if (status === 401) return t('로그인이 끝났습니다. 다시 로그인해 주세요.');
  if (status === 403 && body?.error === 'consent') return t('서버 기록에 동의해야 주소로 검사할 수 있습니다.');
  if (status === 429 && body?.error === 'quota') return t('오늘의 주소 검사 횟수를 모두 썼습니다. 한국 시간 자정에 다시 채워집니다.');
  if (body?.error === 'blocked') return BLOCKED[body.reason] ?? BLOCKED.invalid;
  if (body?.error === 'fetch') {
    if (body.reason === 'status') return t('사이트가 {status} 응답으로 문서를 주지 않았습니다.', { status: body.status });
    // 넘겨진 주소가 걸러진 경우도 여기로 온다
    return FETCH[body.reason] ?? BLOCKED[body.reason] ?? FETCH.network;
  }
  if (status === 503) return t('주소 검사가 아직 켜져 있지 않습니다.');
  return t('서버가 요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
};

// 문서의 글자 인코딩. 응답 머리글이 먼저고, 없으면 문서 앞머리의 선언을 본다. 국내 사이트에는 EUC-KR 이 남아 있다
export const sniffCharset = (bytes, header = '') => {
  if (header) return header.toLowerCase();
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  let head = '';
  for (const b of bytes.subarray(0, 2048)) head += String.fromCharCode(b);
  return /charset\s*=?\s*["']?\s*([\w-]+)/i.exec(head)?.[1].toLowerCase() ?? 'utf-8';
};

export const decode = (bytes, charset) => {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    // 브라우저가 모르는 이름이면 UTF-8 로 읽는다
    return new TextDecoder().decode(bytes);
  }
};

// 받아 온 문서에서 무엇을 반영했고 무엇을 못 했는지를 문장으로 만든다.
// 반영하지 못한 스타일이 있으면 수치가 실제 화면과 다를 수 있다 — 조용히 넘기지 않는다(작업 지침)
export const fetchNotes = (info) => {
  const notes = [];
  const missed = info.stylesFound - info.stylesApplied;
  if (missed > 0) notes.push({ warn: true, text: t('스타일시트 {stylesFound}개 중 {missed}개를 반영하지 못했습니다. 그 스타일이 정하는 색은 결과에 빠져 있습니다.', { stylesFound: info.stylesFound, missed }) });
  if (info.imports > 0) notes.push({ warn: true, text: t('스타일 안의 @import {imports}건은 따라가지 않았습니다. 거기서 정하는 색은 결과에 빠져 있습니다.', { imports: info.imports }) });
  if (info.mode === 'rendered') notes.push({ warn: false, text: t('클라우드 브라우저가 그린 화면을 검사했습니다. 렌더링 중에는 같은 출처의 리소스를 사용하며, 다른 출처에 의존하는 내용은 빠질 수 있습니다.') });
  if (info.mode !== 'rendered' && info.scripts > 0) notes.push({ warn: false, text: t('스크립트 {scripts}개는 실행하지 않았습니다. 스크립트가 그리는 화면은 검사에 들어가지 않습니다.', { scripts: info.scripts }) });
  if (info.frames > 0) notes.push({ warn: false, text: t('프레임 {frames}개의 안쪽은 불러오지 않았습니다.', { frames: info.frames }) });
  return notes;
};

// 재검사 목록의 앞 점수는 판 없이 숫자만 온다. 검사 기록에서 같은 주소의 바로 앞 검사를 찾아 판이 같은지 본다.
// 기록이 지워져 알 수 없으면 견주지 않는다
export const sameScoring = (scans, host, path) => {
  const [now, before] = (Array.isArray(scans) ? scans : []).filter((s) => s.host === host && s.path === path && s.summary);
  return Boolean(now && before) && now.summary.scoring !== undefined && now.summary.scoring === before.summary.scoring;
};

// 같은 주소의 앞 검사와 이번 검사의 수치를 견줘 한 줄로 말한다. 앞 기록이 없으면 그렇게 말한다.
// 서버에는 수치만 있어 어느 자리가 달라졌는지는 알 수 없다 — 자리는 검사 화면의 비교에서 본다
export const changeText = (before, after) => {
  if (!after) return '–';
  if (!before) return t('앞선 기록 없음');
  const parts = [];
  const moved = (label, was, now) => {
    if (!Number.isInteger(was) || !Number.isInteger(now) || was === now) return;
    parts.push(`${label} ${was} → ${now}`);
  };
  // 계산 방식의 판이 다르면 화면이 그대로여도 점수가 달라진다. 점수는 견주지 않고 그 사실만 적는다
  if (before.scoring === after.scoring) moved(t('점수'), before.score, after.score);
  else if (Number.isInteger(before.score) && Number.isInteger(after.score)) parts.push(t('점수 계산 방식이 달라 점수는 비교하지 않음'));
  moved(t('명암비 미달'), before.fail, after.fail);
  moved(t('판단 불가'), before.undeterminable, after.undeterminable);
  moved(t('규칙 위반'), before.issues, after.issues);
  return parts.length ? parts.join(' · ') : t('달라진 수치 없음');
};
