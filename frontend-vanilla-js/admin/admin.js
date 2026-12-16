'use strict';
// 운영 현황. 서버가 준 집계 수치를 표로 그린다. 운영자가 아니면 서버가 없는 길처럼 답하고 화면은 안내만 보여 준다
import { $, el } from '/lib/dom.js';
import { adminView } from '/lib/admin-view.js';
import { t } from '/lib/i18n.js';

const row = (cells) => {
  const tr = el('tr');
  cells.forEach((cell, index) => {
    const node = el(index === 0 ? 'th' : 'td');
    if (index === 0) node.scope = 'row';
    if (cell instanceof Node) node.append(cell);
    else node.textContent = cell;
    tr.append(node);
  });
  return tr;
};

// 막대는 글자를 거드는 장식이다. 값은 항상 글자로 읽힌다
const bar = (share) => {
  const track = el('span', 'bar');
  track.setAttribute('aria-hidden', 'true');
  const fill = el('span');
  fill.style.width = `${Math.round(share * 100)}%`;
  track.append(fill);
  return track;
};

const fill = (id, rows, columns, empty) => {
  const body = $(id);
  body.replaceChildren(...(rows.length ? rows : [row([empty, ...Array(columns - 1).fill('')])]));
};

const draw = (view) => {
  const figures = view.figures.map(([label, value]) => {
    const box = el('div');
    box.append(el('dt', '', label), el('dd', '', value));
    return box;
  });
  $('summary').replaceChildren(...figures);
  $('visitors').replaceChildren(...view.visitors.map(([label, value]) => {
    const box = el('div');
    box.append(el('dt', '', label), el('dd', '', value));
    return box;
  }));
  $('visitors-note').textContent = view.visitorNote;
  for (const [id, items] of [['countries', view.countries], ['devices', view.devices], ['browsers', view.browsers], ['systems', view.systems], ['languages', view.languages], ['hours', view.hours], ['gaps', view.gaps]]) {
    fill(id, items.map((item) => row([item.label, item.hits, item.share])), 3, t('기록이 없습니다.'));
  }
  fill('bots', view.bots.map((item) => row([item.label, item.kind, item.hits])), 3, t('로봇이 온 기록이 없습니다.'));
  $('bots-note').textContent = t('AI 로봇의 화면 요청은 {0}회입니다.', { 0: view.aiBotHits });
  fill('ai-sources', view.aiSources.map((item) => row([item.label, item.hits])), 2, t('AI 답변 도구에서 온 유입이 아직 없습니다.'));
  fill('providers', view.providers.map((item) => row([item.label, item.hits])), 2, t('기록이 없습니다.'));
  fill('features', view.features.map((item) => row([item.label, item.hits])), 2, t('기록이 없습니다.'));
  $('summary-note').textContent = view.note;
  fill('weeks', view.weeks.map((week) => row([week.label, week.visitors, week.entries, week.views, week.signups, week.rate, week.scans, bar(week.share)])), 8, t('기록이 없습니다.'));
  fill('days', view.days.map((day) => row([day.label, day.visitors, day.fresh, day.entries, day.views, bar(day.share)])), 6, t('기록이 없습니다.'));
  fill('sources', view.sources.map((item) => row([item.label, item.hits])), 2, t('아직 유입이 없습니다.'));
  fill('paths', view.paths.map((item) => row([item.label, item.hits])), 2, t('아직 조회가 없습니다.'));
  fill('jobs', view.jobs.map((job) => row([job.name, job.status, job.last])), 3, t('등록된 보관 작업이 없습니다.'));
};

const start = async () => {
  const state = $('state');
  let response = null;
  try {
    response = await fetch('/api/admin/stats');
  } catch {
    response = null;
  }
  if (response?.status === 404) {
    state.textContent = '';
    $('denied').hidden = false;
    return;
  }
  const stats = response?.ok ? (await response.json().catch(() => null))?.stats : null;
  if (!stats) {
    state.textContent = t('운영 수치를 불러오지 못했습니다. 잠시 뒤 새로고침하세요.');
    return;
  }
  draw(adminView(stats));
  $('board').hidden = false;
  state.textContent = t('{today} 기준, 최근 {days}일({0}주)의 수치입니다.', { today: stats.today, days: stats.days, 0: Math.round(stats.days / 7) });
};

start();
