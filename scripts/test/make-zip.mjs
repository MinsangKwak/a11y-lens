'use strict';
// 테스트용 ZIP 을 손으로 조립한다. 압축 도구를 의존성으로 들이지 않고, 깨진 꼴(크기를 속인 항목 · 암호 표시)도 만들 수 있어야 한다

import { deflateRawSync } from 'node:zlib';

const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

// files: { path, content, store?, flags?, declared? } — declared 로 목록의 크기를 속인다
export const makeZip = (files) => {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.isBuffer(file.path) ? file.path : Buffer.from(file.path, 'utf8');
    const raw = Buffer.from(file.content ?? '');
    const data = file.store ? raw : deflateRawSync(raw);
    const method = file.store ? 0 : 8;
    const flags = file.flags ?? 0x800;
    const size = file.declared ?? raw.length;
    // CRC 는 읽는 쪽이 보지 않아 0 으로 둔다
    const common = Buffer.concat([u16(20), u16(flags), u16(method), u16(0), u16(0), u32(0), u32(data.length), u32(size), u16(name.length), u16(0)]);
    const local = Buffer.concat([u32(0x04034b50), common, name, data]);
    centrals.push(Buffer.concat([u32(0x02014b50), u16(20), common, u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(directory.length), u32(offset), u16(0)]);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
};
