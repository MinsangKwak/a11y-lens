'use strict';
// 변경 기록(frontend-vanilla-js/changelog/changes.json)을 /changelog/ 화면의 HTML 로 바꾼다. 빌드 시점에 넣어 스크립트 없이 읽힌다

const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 잘못 적힌 기록이 조용히 빠지지 않게 모양이 틀리면 빌드를 멈춘다
export const checkChanges = (changes) => {
  if (!Array.isArray(changes) || !changes.length) throw new Error('changes.json 에 기록이 없습니다.');
  let last = '9999-99-99';
  // 버전은 날짜당 한 번만 올린다. 같은 날 바뀐 것은 그날 기록의 항목에 이어 적는다
  const versions = new Set();
  for (const entry of changes) {
    if (!/^\d+\.\d+\.\d+$/.test(entry.version ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date ?? '') || !entry.title || !entry.kind || !Array.isArray(entry.items) || !entry.items.length) {
      throw new Error(`changes.json 의 기록 모양이 틀립니다: ${JSON.stringify(entry).slice(0, 80)}`);
    }
    if (entry.date > last) throw new Error('changes.json 은 새 기록이 위에 오도록 적습니다.');
    if (entry.date === last) throw new Error(`changes.json 에 ${entry.date} 기록이 둘입니다. 버전은 날짜당 한 번만 올리고 같은 날 변경은 한 기록에 묶습니다.`);
    if (versions.has(entry.version)) throw new Error(`changes.json 에 버전 ${entry.version} 기록이 둘입니다.`);
    versions.add(entry.version);
    last = entry.date;
  }
  return changes;
};

// 다른 언어의 화면을 만들 때는 문구를 옮기는 함수(say)를 받는다
export const renderChanges = (changes, say = (text) => text) => checkChanges(changes).map((entry) => `          <li>
            <p class="change-when"><strong>${say('엔진')} ${esc(entry.version)}</strong><time datetime="${esc(entry.date)}">${esc(entry.date)}</time> · ${esc(say(entry.kind))}</p>
            <div>
              <h3>${esc(say(entry.title))}</h3>
              <ul>
${entry.items.map((item) => `                <li>${esc(say(item))}</li>`).join('\n')}
              </ul>
            </div>
          </li>`).join('\n');
