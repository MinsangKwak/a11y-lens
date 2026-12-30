'use strict';
// 업데이트 노트의 보기 전환(날짜별 · 분야별), 분야 고르기, 검색. 빌드가 넣은 날짜별 목록을 읽어 그대로 쓴다.
// 스크립트가 없으면 날짜별 전체가 그대로 보인다. 고른 조건은 주소(?view=topic&area=score&q=…)에 남겨 그대로 전할 수 있다
import { $, el } from '/lib/dom.js';
import { t } from '/lib/i18n.js';

const VIEWS = ['date', 'topic'];
const areaSelect = $('note-area');
const AREAS = [...areaSelect.options].filter((option) => option.value !== 'all').map((option) => ({ code: option.value, label: option.textContent }));
const isArea = (code) => AREAS.some((area) => area.code === code);
// 달마다 먼저 보이는 배포 수. 나머지는 '더 보기'로 편다. 조건을 걸었을 때는 맞는 것을 모두 보인다
const FIRST = 3;

// 빌드가 넣은 목록에서 배포와 항목을 읽는다. 화면에 적힌 글이 곧 원본이라 두 보기의 건수가 어긋나지 않는다
const releases = [...document.querySelectorAll('#note-dates .release-note')].map((node) => ({
  node,
  month: node.closest('.note-month'),
  date: node.dataset.date,
  when: node.querySelector('.note-when'),
  title: node.querySelector('.note-title').textContent,
  more: node.querySelector('.note-more'),
  items: [...node.querySelectorAll('.note-items > li')].map((item) => ({ node: item, id: item.id, area: item.dataset.area, brief: item.dataset.brief, text: item.textContent })),
}));
const months = [...document.querySelectorAll('#note-dates .note-month')];
const fold = (text) => text.toLocaleLowerCase(document.documentElement.lang);

const params = new URLSearchParams(location.search);
const state = {
  view: VIEWS.includes(params.get('view')) ? params.get('view') : 'date',
  area: isArea(params.get('area')) ? params.get('area') : 'all',
  query: (params.get('q') ?? '').slice(0, 80),
  opened: new Set(),
};

// 조건에 맞는 항목. 검색은 그날의 요약과 항목의 글을 함께 본다
const matches = (release, item) => {
  if (state.area !== 'all' && item.area !== state.area) return false;
  const query = fold(state.query.trim());
  return !query || fold(`${release.title} ${item.brief} ${item.text}`).includes(query);
};

const countText = (releaseCount, itemCount) => t('배포 {releases}회 · 변경 {count}건', { releases: releaseCount, count: itemCount });
const moreText = (count) => t('변경 사항 {count}건 보기', { count });
const narrowed = () => state.area !== 'all' || state.query.trim() !== '';

const showDates = () => {
  let total = 0;
  for (const month of months) {
    const inMonth = releases.filter((release) => release.month === month);
    let shownReleases = 0;
    let shownItems = 0;
    let folded = 0;
    for (const release of inMonth) {
      const hits = release.items.filter((item) => matches(release, item));
      for (const item of release.items) item.node.hidden = !hits.includes(item);
      release.more.querySelector('summary').textContent = moreText(hits.length);
      // 그날 꼬리표는 조건에 맞는 분야만 남긴다
      for (const mark of release.node.querySelectorAll('.note-areas > li')) mark.hidden = !hits.some((item) => item.area === mark.dataset.area);
      const show = hits.length > 0;
      if (show) {
        shownReleases += 1;
        shownItems += hits.length;
      }
      const beyond = show && !narrowed() && !state.opened.has(month.dataset.month) && shownReleases > FIRST;
      if (beyond) folded += 1;
      release.node.hidden = !show || beyond;
    }
    month.hidden = !shownReleases;
    month.querySelector('.note-count').textContent = countText(shownReleases, shownItems);
    const foot = month.querySelector('.note-month-foot');
    const open = foot.querySelector('button');
    open.hidden = !folded;
    open.textContent = t('{month}월 변경 {count}회 더 보기', { month: Number(month.dataset.month.slice(5)), count: folded });
    total += shownItems;
  }
  // 다음 달로 가는 링크는 보이는 달끼리 잇는다
  const visible = months.filter((month) => !month.hidden);
  for (const month of months) {
    const next = visible[visible.indexOf(month) + 1];
    const link = month.querySelector('.note-month-foot a');
    link.hidden = !next;
    if (next) {
      link.href = `#${next.id}`;
      link.textContent = t('{month}월로 이동', { month: Number(next.dataset.month.slice(5)) });
    }
    month.querySelector('.note-month-foot').hidden = link.hidden && month.querySelector('.note-month-foot button').hidden;
  }
  return total;
};

// 분야별 보기. 분야마다 그 분야의 항목이 있는 배포일을 새 것부터 적는다. 항목은 날짜별 목록의 것을 베껴 건수가 같다
const showTopics = () => {
  const box = $('note-topics');
  box.replaceChildren();
  let total = 0;
  for (const area of AREAS) {
    if (state.area !== 'all' && state.area !== area.code) continue;
    const rows = releases.map((release) => ({ release, hits: release.items.filter((item) => item.area === area.code && matches(release, item)) })).filter((row) => row.hits.length);
    if (!rows.length) continue;
    const count = rows.reduce((sum, row) => sum + row.hits.length, 0);
    total += count;
    const section = el('section', 'note-month');
    section.setAttribute('aria-labelledby', `topic-${area.code}`);
    const head = el('div', 'note-month-head');
    const title = el('h2', '', area.label);
    title.id = `topic-${area.code}`;
    head.append(title, el('p', 'note-count', countText(rows.length, count)));
    const list = el('ol', 'note-list');
    for (const { release, hits } of rows) {
      const row = el('li', 'release-note');
      row.append(release.when.cloneNode(true));
      const body = el('div', 'note-body');
      // 그 분야에서 그날 가장 먼저 적은 변경을 제목으로 쓴다
      body.append(el('h3', 'note-title', hits[0].brief));
      const more = el('details', 'note-more');
      more.open = state.area !== 'all' && rows[0].release === release;
      more.append(el('summary', '', moreText(hits.length)));
      const items = el('ul', 'note-items');
      for (const item of hits) items.append(el('li', '', item.text));
      more.append(items);
      const link = el('a', 'note-link', t('{date} 전체 변경 사항 보기', { date: release.when.querySelector('time').textContent }));
      link.href = `/changelog/#${release.node.id}`;
      body.append(more, link);
      row.append(body);
      list.append(row);
    }
    section.append(head, list);
    box.append(section);
  }
  return total;
};

const write = () => {
  const next = new URLSearchParams();
  if (state.view !== 'date') next.set('view', state.view);
  if (state.area !== 'all') next.set('area', state.area);
  if (state.query.trim()) next.set('q', state.query.trim());
  const search = next.toString();
  history.replaceState(null, '', `/changelog/${search ? `?${search}` : ''}${location.hash}`);
};

const render = (announce = true) => {
  for (const button of document.querySelectorAll('.note-view')) button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
  areaSelect.value = state.area;
  if ($('note-query').value !== state.query) $('note-query').value = state.query;
  $('note-clear').hidden = !state.query;
  const total = state.view === 'date' ? showDates() : showTopics();
  $('note-dates').hidden = state.view !== 'date' || !total;
  $('note-topics').hidden = state.view !== 'topic' || !total;
  $('note-empty').hidden = total > 0;
  if (announce) $('note-status').textContent = narrowed() ? t('조건에 맞는 변경 {count}건', { count: total }) : '';
  write();
};

// 달마다 '더 보기'와 다음 달로 가는 링크를 둔다
for (const month of months) {
  const foot = el('p', 'note-month-foot');
  const open = el('button', 'note-open');
  open.type = 'button';
  open.addEventListener('click', () => {
    const first = releases.find((release) => release.month === month && release.node.hidden);
    state.opened.add(month.dataset.month);
    render(false);
    // 새로 펼친 첫 배포의 제목으로 초점을 옮긴다. 누른 버튼은 사라진다
    first?.node.querySelector('.note-title').focus();
  });
  foot.append(open, el('a', 'note-next'));
  month.append(foot);
}

// 옛 주소(#v-0-3-0)와 항목 주소(#change-…)는 그 배포를 펼치고 제목으로 옮긴다
const openHash = () => {
  const target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  const release = releases.find((entry) => entry.node === target || entry.node.contains(target));
  if (!release) return;
  state.view = 'date';
  state.area = 'all';
  state.query = '';
  state.opened.add(release.month.dataset.month);
  render(false);
  release.more.open = true;
  const title = release.node.querySelector('.note-title');
  title.scrollIntoView({ block: 'start' });
  title.focus({ preventScroll: true });
};

for (const button of document.querySelectorAll('.note-view')) button.addEventListener('click', () => {
  state.view = button.dataset.view;
  render();
});
areaSelect.addEventListener('change', () => {
  state.area = areaSelect.value;
  render();
});
$('note-query').addEventListener('input', () => {
  state.query = $('note-query').value.slice(0, 80);
  render();
});
// '지우기'는 검색어만 지운다. 고른 분야와 보기는 그대로 둔다
$('note-clear').addEventListener('click', () => {
  state.query = '';
  render();
  $('note-query').focus();
});
// '검색어와 분야 초기화'는 검색어와 분야를 함께 지운다. 보기는 그대로 둔다
$('note-reset').addEventListener('click', () => {
  state.query = '';
  state.area = 'all';
  render();
  $('note-query').focus();
});
addEventListener('hashchange', openHash);

$('note-tools').hidden = false;
render(false);
openHash();
// 브라우저는 주소의 # 자리로 옮긴 뒤에 초점을 비운다. 다 불러온 뒤에 한 번 더 제목으로 옮긴다
if (location.hash.length > 1 && document.readyState !== 'complete') addEventListener('load', () => setTimeout(openHash, 0), { once: true });
