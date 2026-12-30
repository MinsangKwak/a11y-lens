'use strict';
// 업데이트 노트(frontend-vanilla-js/changelog/changes.json)를 /changelog/ 화면의 HTML 로 바꾼다.
// 빌드 시점에 날짜별 보기 전체를 넣어 스크립트 없이 읽힌다. 분야별 보기와 검색은 화면의 스크립트가 이 HTML 에서 만든다

import { escapeHtml as esc } from './escape-html.mjs';

// 분야는 여섯 개다. 항목마다 대표 분야 하나를 적는다. 화면의 고르는 칸과 꼬리표가 이 순서를 따른다
export const CHANGE_AREAS = {
  score: '검사·판정',
  results: '결과·재검사',
  handoff: '보드·공유',
  data: '계정·데이터',
  ui: '화면·도구',
  ops: '성능·운영',
};

// 잘못 적힌 기록이 조용히 빠지지 않게 모양이 틀리면 빌드를 멈춘다
export const checkChanges = (changes) => {
  if (!Array.isArray(changes) || !changes.length) throw new Error('changes.json 에 기록이 없습니다.');
  let last = '9999-99-99';
  // 버전은 날짜당 한 번만 올린다. 같은 날 바뀐 것은 그날 기록의 항목에 이어 적는다
  const versions = new Set();
  // 항목의 id 는 처음 붙인 것을 지킨다. 문구나 번역을 고쳐도 바꾸지 않는다
  const ids = new Set();
  for (const entry of changes) {
    if (!/^\d+\.\d+\.\d+$/.test(entry.version ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date ?? '') || !entry.title || !entry.kind || !entry.summary || !Array.isArray(entry.items) || !entry.items.length) {
      throw new Error(`changes.json 의 기록 모양이 틀립니다: ${JSON.stringify(entry).slice(0, 80)}`);
    }
    if (entry.date > last) throw new Error('changes.json 은 새 기록이 위에 오도록 적습니다.');
    if (entry.date === last) throw new Error(`changes.json 에 ${entry.date} 기록이 둘입니다. 버전은 날짜당 한 번만 올리고 같은 날 변경은 한 기록에 묶습니다.`);
    if (versions.has(entry.version)) throw new Error(`changes.json 에 버전 ${entry.version} 기록이 둘입니다.`);
    versions.add(entry.version);
    last = entry.date;
    for (const item of entry.items) {
      if (!item || typeof item !== 'object' || !item.text || !item.brief) throw new Error(`changes.json ${entry.date} 의 항목에 글(text · brief)이 없습니다.`);
      if (!Object.hasOwn(CHANGE_AREAS, item.area)) throw new Error(`changes.json ${entry.date} 의 항목에 분야가 없거나 모르는 분야입니다: ${String(item.area)}`);
      if (!/^change-[0-9a-f]{10}$/.test(item.id ?? '')) throw new Error(`changes.json ${entry.date} 의 항목 id 모양이 틀립니다: ${String(item.id)}`);
      if (ids.has(item.id)) throw new Error(`changes.json 에 항목 id ${item.id} 가 둘입니다.`);
      ids.add(item.id);
    }
  }
  return changes;
};

// 옛 주소(#v-0-3-0)가 그대로 열리도록 버전으로 만든 이름을 지킨다
const anchor = (entry) => `v-${entry.version.replace(/\./g, '-')}`;
const dotted = (date) => `${date.slice(0, 4)}. ${date.slice(5, 7)}. ${date.slice(8, 10)}.`;

// 그날 바뀐 분야를 항목이 많은 순서로 적는다
const areasOf = (entry) => {
  const count = new Map();
  for (const item of entry.items) count.set(item.area, (count.get(item.area) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([area]) => area);
};

// 날짜별 보기. 연 · 월로 묶어 새 것부터 적는다. 다른 언어의 화면을 만들 때는 문구를 옮기는 함수(say)를 받는다
// 달 제목의 연 · 월과 건수는 숫자라 사전의 열쇠에 넣지 않고 틀({year} · {month} · {count})만 옮긴다
export const renderChanges = (changes, say = (text) => text) => {
  const months = new Map();
  for (const entry of checkChanges(changes)) {
    const key = entry.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(entry);
  }
  const fill = (text, values) => say(text).replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
  const note = (entry) => `            <li class="release-note" id="${anchor(entry)}" data-date="${esc(entry.date)}" data-version="${esc(entry.version)}">
              <p class="note-when"><time datetime="${esc(entry.date)}">${dotted(entry.date)}</time><span class="note-version">v${esc(entry.version)}</span><span class="note-kind">${esc(say(entry.kind))}</span></p>
              <div class="note-body">
                <h3 class="note-title" tabindex="-1">${esc(say(entry.summary))}</h3>
                <ul class="note-areas" aria-label="${esc(say('바뀐 분야'))}">
${areasOf(entry).map((area) => `                  <li class="kms-tag" data-area="${area}">${esc(say(CHANGE_AREAS[area]))}</li>`).join('\n')}
                </ul>
                <details class="note-more">
                  <summary>${esc(fill('변경 사항 {count}건 보기', { count: entry.items.length }))}</summary>
                  <ul class="note-items">
${entry.items.map((item) => `                    <li id="${item.id}" data-area="${item.area}" data-brief="${esc(say(item.brief))}">${esc(say(item.text))}</li>`).join('\n')}
                  </ul>
                </details>
              </div>
            </li>`;
  return [...months].map(([key, entries]) => `        <section class="note-month" id="m-${key}" data-month="${key}" aria-labelledby="m-${key}-title">
          <div class="note-month-head">
            <h2 id="m-${key}-title">${esc(fill('{year}년 {month}월', { year: key.slice(0, 4), month: Number(key.slice(5, 7)) }))}</h2>
            <p class="note-count">${esc(fill('배포 {releases}회 · 변경 {count}건', { releases: entries.length, count: entries.reduce((sum, entry) => sum + entry.items.length, 0) }))}</p>
          </div>
          <ol class="note-list">
${entries.map(note).join('\n')}
          </ol>
        </section>`).join('\n');
};
