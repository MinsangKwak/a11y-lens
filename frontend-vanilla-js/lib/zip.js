'use strict';
import { t } from './i18n.js';
// ZIP 을 브라우저 안에서 푼다. 프로젝트를 통째로 올릴 때 가장 흔한 꼴이 ZIP 이라 받는다
// 압축 해제는 브라우저와 node 22 에 들어 있는 DecompressionStream 을 쓴다 — 라이브러리를 들이면 의존성 승인이 필요하다
// 목록(중앙 디렉터리)만 먼저 읽고, 한도 검사를 통과한 항목만 푼다. 선언된 크기를 믿지 않고 푸는 중에도 다시 센다

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
// 끝 기록 22바이트 + 주석 최대 65535바이트 안에서만 서명을 찾는다
const EOCD_SEARCH = 22 + 65535;

export class ZipError extends Error {}

const fail = (message) => {
  throw new ZipError(message);
};

// 한국 공공·금융 사이트에는 아직 EUC-KR 파일이 남아 있다. UTF-8 로 엄격히 읽어 보고 깨지면 EUC-KR 로 다시 읽는다
export const decodeText = (bytes) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
};

// 이름에 UTF-8 표시(비트 11)가 없으면 Windows 에서 만든 EUC-KR 이름일 수 있다
const decodeName = (bytes, utf8) => (utf8 ? new TextDecoder('utf-8').decode(bytes) : decodeText(bytes));

// ZIP 의 파일 목록. 풀지 않고 이름 · 선언된 크기 · 위치만 돌려준다
export const listZip = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - EOCD_SEARCH); i--) {
    if (view.getUint32(i, true) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) fail(t('ZIP 파일이 아니거나 끝이 잘렸습니다.'));
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  const start = view.getUint32(end + 16, true);
  // 4GB · 65535개를 넘는 ZIP64 는 이 화면의 한도를 한참 넘는다
  if (count === 0xffff || start === 0xffffffff) fail(t('ZIP64 형식은 읽지 않습니다. 폴더를 나눠 다시 압축해 주세요.'));
  if (start + size > end) fail(t('ZIP 목록이 깨져 있습니다.'));

  const entries = [];
  let at = start;
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== CENTRAL) fail(t('ZIP 목록이 깨져 있습니다.'));
    const flags = view.getUint16(at + 8, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const path = decodeName(bytes.subarray(at + 46, at + 46 + nameLength), Boolean(flags & 0x800));
    // macOS 가 넣는 자원 파일은 내용이 아니다
    const junk = path.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(path);
    if (!path.endsWith('/') && !junk) {
      entries.push({
        path,
        name: path.slice(path.lastIndexOf('/') + 1),
        size: view.getUint32(at + 24, true),
        packed: view.getUint32(at + 20, true),
        method: view.getUint16(at + 10, true),
        encrypted: Boolean(flags & 1),
        offset: view.getUint32(at + 42, true),
      });
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
};

// 항목 하나를 푼다. limit 를 넘게 풀리면 멈춘다 — 목록의 크기는 만든 쪽이 적은 값이라 작게 속일 수 있다
export const readEntry = async (bytes, entry, limit = entry.size) => {
  if (entry.encrypted) fail(t('암호가 걸린 파일은 읽지 않습니다: {path}', { path: entry.path }));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== LOCAL) fail(t('ZIP 내용이 깨져 있습니다.'));
  // 지역 헤더의 이름 · 부가 정보 길이는 중앙 목록과 다를 수 있어 여기서 다시 읽는다
  const from = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const packed = bytes.subarray(from, from + entry.packed);
  if (packed.length !== entry.packed) fail(t('ZIP 내용이 깨져 있습니다.'));
  if (entry.method === 0) {
    if (packed.length > limit) fail(t('선언한 크기보다 큰 파일이 있습니다: {path}', { path: entry.path }));
    return packed;
  }
  if (entry.method !== 8) fail(t('지원하지 않는 압축 방식입니다: {path}', { path: entry.path }));

  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel();
        fail(t('선언한 크기보다 크게 풀리는 파일이 있습니다: {path}', { path: entry.path }));
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ZipError) throw error;
    fail(t('압축을 풀지 못했습니다: {path}', { path: entry.path }));
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
};
