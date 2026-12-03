'use strict';
// 검사 프레임에서 단독으로 실행한다. 스크린리더가 문서를 처음부터 읽을 때 만나는 순서를 글로 옮긴다.
// 실제 발화는 스크린리더와 브라우저마다 다르다. 여기는 DOM 순서와 역할·이름만 보여 준다.
export function collectReadingOrder(doc) {
  const section = { title: '읽기 순서 미리보기', total: 0, items: [] };
  const win = doc.defaultView;
  if (!win || !doc.body) return section;
  const limit = 80;
  const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const cut = (value) => (value.length > 120 ? value.slice(0, 119) + '…' : value);
  const landmarks = { nav: '탐색 영역', main: '본문 영역', aside: '보조 영역', header: '머리말 영역', footer: '바닥글 영역', search: '검색 영역' };
  const roleNames = { navigation: '탐색 영역', main: '본문 영역', complementary: '보조 영역', banner: '머리말 영역', contentinfo: '바닥글 영역', search: '검색 영역', button: '버튼', link: '링크', heading: '제목', img: '이미지', checkbox: '체크박스', radio: '라디오 버튼', tab: '탭', switch: '스위치', textbox: '입력란', dialog: '대화상자', alert: '알림' };
  const inputTypes = { checkbox: '체크박스', radio: '라디오 버튼', submit: '버튼', button: '버튼', reset: '버튼', image: '이미지 버튼', range: '슬라이더', file: '파일 선택', search: '검색 입력란', password: '비밀번호 입력란' };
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
  const hidden = (element) => {
    if (element.closest('[hidden], [inert], [aria-hidden="true" i]')) return true;
    const style = win.getComputedStyle(element);
    if (style.display === 'none' || style.visibility !== 'visible') return true;
    for (let closed = element.parentElement?.closest('details:not([open])'); closed; closed = closed.parentElement?.closest('details:not([open])')) {
      if (!closed.querySelector(':scope > summary')?.contains(element)) return true;
    }
    return false;
  };
  const refText = (element) => clean((element.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((id) => doc.getElementById(id)?.textContent).join(' '));
  // 입력값은 읽지 않는다. 화면에 적힌 개인정보가 목록으로 새지 않게 한다
  const textOf = (element) => {
    const chunks = [];
    const walker = doc.createTreeWalker(element, 5, {
      acceptNode(node) {
        if (node.nodeType !== 1) return 1;
        if (node.matches('script, style, template, noscript, input, textarea, select, [contenteditable]:not([contenteditable="false" i])')) return 2;
        return node !== element && hidden(node) ? 2 : 1;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const piece = node.nodeType === 3 ? clean(node.data) : node.localName === 'img' ? clean(node.getAttribute('alt')) : '';
      if (piece) chunks.push(piece);
    }
    return clean(chunks.join(' '));
  };
  const nameOf = (element) => refText(element) || clean(element.getAttribute('aria-label')) || clean(Array.from(element.labels || [], (label) => textOf(label)).join(' ')) || textOf(element) || clean(element.getAttribute('title'));
  const add = (element, label, detail) => {
    section.total += 1;
    if (section.items.length < limit) section.items.push({ label: cut(label), detail, selector: selectorOf(element) });
  };

  const walker = doc.createTreeWalker(doc.body, 5, {
    acceptNode(node) {
      if (node.nodeType === 3) return clean(node.data) ? 1 : 2;
      if (node.matches('script, style, template, noscript')) return 2;
      return hidden(node) ? 2 : 1;
    },
  });
  // 글자 조각은 가까운 블록 요소 단위로 묶는다. 한 문단이 낱말마다 쪼개지지 않게 한다
  let run = null;
  const flush = () => {
    if (run && run.text) add(run.block, run.text, '글');
    run = null;
  };
  const blockOf = (node) => {
    let element = node.parentElement;
    while (element && element !== doc.body && win.getComputedStyle(element).display.startsWith('inline')) element = element.parentElement;
    return element || doc.body;
  };
  const skipInside = (element) => { walker.currentNode = element; while (walker.lastChild()) { /* 마지막 자손까지 내려간다 */ } };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 3) {
      const block = blockOf(node);
      if (!run || run.block !== block) { flush(); run = { block, text: '' }; }
      run.text = clean(run.text + ' ' + node.data);
      continue;
    }
    const tag = node.localName;
    const role = clean(node.getAttribute('role')).toLowerCase().split(' ')[0];
    if (role === 'presentation' || role === 'none') continue;
    if (/^h[1-6]$/.test(tag) || role === 'heading') {
      flush();
      const level = node.getAttribute('aria-level') || (/^h[1-6]$/.test(tag) ? tag.slice(1) : '');
      add(node, nameOf(node) || '이름 없는 제목', '제목' + (level ? ' ' + level + '단계' : ''));
      skipInside(node);
    } else if (tag === 'img' || role === 'img') {
      const alt = tag === 'img' ? node.getAttribute('alt') : null;
      if (alt === '' && !refText(node) && !node.getAttribute('aria-label')) continue;
      flush();
      const name = refText(node) || clean(node.getAttribute('aria-label')) || clean(alt) || clean(node.getAttribute('title'));
      add(node, name || '이름 없는 이미지', name ? '이미지' : '이미지 · 대체 텍스트 없음');
      skipInside(node);
    } else if (tag === 'a' && node.hasAttribute('href') || role === 'link') {
      flush();
      add(node, nameOf(node) || '이름 없는 링크', '링크');
      skipInside(node);
    } else if (tag === 'button' || tag === 'summary' || role === 'button' || role === 'tab' || role === 'switch' || role === 'checkbox' || role === 'radio') {
      flush();
      add(node, nameOf(node) || '이름 없는 ' + (roleNames[role] || '버튼'), roleNames[role] || (tag === 'summary' ? '펼침 버튼' : '버튼'));
      skipInside(node);
    } else if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      if (node.type === 'hidden') continue;
      flush();
      const kind = tag === 'select' ? '선택 목록' : tag === 'textarea' ? '여러 줄 입력란' : inputTypes[node.type] || '입력란';
      const states = [kind];
      if (node.required || node.getAttribute('aria-required') === 'true') states.push('필수');
      if (node.disabled) states.push('사용 불가');
      add(node, nameOf(node) || clean(node.getAttribute('placeholder')) || '이름 없는 ' + kind, states.join(' · '));
      skipInside(node);
    } else if (tag === 'ul' || tag === 'ol' || role === 'list') {
      flush();
      const count = [...node.children].filter((child) => child.localName === 'li' || child.getAttribute('role') === 'listitem').length;
      add(node, '항목 ' + count + '개', '목록 시작');
    } else if (tag === 'table' || role === 'table' || role === 'grid') {
      flush();
      const caption = clean(node.querySelector(':scope > caption')?.textContent) || refText(node) || clean(node.getAttribute('aria-label'));
      add(node, caption || '이름 없는 표', '표 · ' + node.querySelectorAll('tr').length + '행');
    } else if (tag === 'iframe') {
      flush();
      add(node, clean(node.getAttribute('title')) || '이름 없는 프레임', '프레임 · 안쪽 문서는 따로 확인');
    } else if (landmarks[tag] || (roleNames[role] && roleNames[role].endsWith('영역'))) {
      // 구획 안의 header · footer 는 랜드마크가 아니다
      if ((tag === 'header' || tag === 'footer') && !role && node.closest('article, aside, main, nav, section')) continue;
      flush();
      const name = refText(node) || clean(node.getAttribute('aria-label'));
      add(node, name || roleNames[role] || landmarks[tag], '랜드마크' + (name ? ' · ' + (roleNames[role] || landmarks[tag]) : ''));
    }
  }
  flush();
  return section;
}
