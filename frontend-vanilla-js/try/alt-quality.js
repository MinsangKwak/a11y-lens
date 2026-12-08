'use strict';
import { t } from '../lib/i18n.js';
// 검사 프레임에서 단독으로 실행한다. 대체 텍스트가 있지만 뜻을 전하지 못할 가능성이 큰 값을 고른다.
// 고르는 것은 형식뿐이다. 문구가 이미지의 뜻에 맞는지는 사람이 본다.
export function collectAltQuality(doc) {
  const section = { title: t('대체 텍스트 품질 후보'), total: 0, items: [] };
  if (!doc.body || !doc.defaultView) return section;
  const limit = 80;
  // 이 길이를 넘는 대체 텍스트는 본문으로 옮길지 살핀다. 150자까지는 걸지 않는다
  const LONG = 150;
  const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const generic = new Set(['image', 'img', 'photo', 'picture', 'pic', 'icon', 'logo', 'banner', 'graphic', 'thumbnail', 'untitled', 'null', 'undefined', 'alt', 'spacer', 'blank',
    '이미지', '사진', '그림', '아이콘', '로고', '배너', '썸네일', '대체텍스트', '대체 텍스트', '제목없음', '제목 없음', '없음', '공백']);
  const positions = new WeakMap();
  const selectorOf = (element) => {
    const path = [];
    for (let part = element; part && part !== doc.body; part = part.parentElement) {
      if (!positions.has(part)) {
        let index = 0;
        for (const sibling of part.parentElement.children) positions.set(sibling, ++index);
      }
      path.unshift(':nth-child(' + positions.get(part) + ')');
    }
    return 'body' + (path.length ? ' > ' + path.join(' > ') : '');
  };
  const reasonOf = (alt, element) => {
    const lower = alt.toLowerCase();
    // 낱말 뒤의 번호·구두점을 떼고 본다. "사진1" · "image_02" 가 여기에 걸린다
    const bare = lower.replace(/[\s_\-.:#()\[\]]*\d*[\s_\-.:#()\[\]]*$/, '').trim();
    if (generic.has(lower) || generic.has(bare)) return t('뜻이 없는 낱말입니다. 이미지가 전하는 내용으로 바꾸거나, 장식이면 alt="" 로 비우세요.');
    if (/\.(png|jpe?g|gif|svg|webp|avif|bmp)$/i.test(alt) || /^(img|dsc|image|screenshot|스크린샷)[_\-\s]?\d+/i.test(alt)) return t('파일 이름으로 보입니다. 이미지가 전하는 내용으로 바꾸세요.');
    // 글자가 하나도 없는 값. \W 는 한글도 기호로 보므로 유니코드 글자 속성으로 가린다
    if (/^[^\p{L}]+$/u.test(alt)) return t('숫자나 기호뿐입니다. 이미지가 전하는 내용으로 바꾸세요.');
    if (/^https?:\/\//i.test(alt)) return t('주소가 들어 있습니다. 이미지가 전하는 내용으로 바꾸세요.');
    if (/(이미지|사진|그림)$/.test(alt) && alt.length <= 12 || /^(image|photo|picture) of\b/i.test(alt)) return t('"이미지" · "사진" 이라는 말은 스크린리더가 이미 알립니다. 그 말을 빼고 내용만 적으세요.');
    if (alt.length > LONG) return t('{length}자입니다. 긴 설명은 본문에 두고 alt 에는 요지만 적는 편이 듣기 쉽습니다.', { length: alt.length });
    const link = element.closest('a[href], button');
    if (link) {
      const around = clean(link.textContent);
      if (around && around === alt) return t('같은 링크·버튼 안의 글자와 똑같아 두 번 읽힙니다. 이미지가 장식이면 alt="" 로 비우세요.');
    }
    const next = clean(element.nextElementSibling?.textContent);
    if (next && next === alt) return t('바로 뒤의 글자와 똑같아 두 번 읽힙니다. 이미지가 장식이면 alt="" 로 비우세요.');
    return '';
  };
  for (const element of doc.body.querySelectorAll('img[alt], input[type="image"][alt], area[alt]')) {
    if (element.closest('[hidden], [inert], [aria-hidden="true" i]')) continue;
    if (element.checkVisibility && !element.checkVisibility()) continue;
    const alt = clean(element.getAttribute('alt'));
    // 빈 alt 는 장식 선언이다. 없는 alt 는 규칙 검사(image-alt)가 잡는다
    if (!alt) continue;
    const reason = reasonOf(alt, element);
    if (!reason) continue;
    section.total += 1;
    if (section.items.length < limit) section.items.push({ label: alt.length > 100 ? alt.slice(0, 99) + '…' : alt, detail: reason, selector: selectorOf(element) });
  }
  return section;
}
