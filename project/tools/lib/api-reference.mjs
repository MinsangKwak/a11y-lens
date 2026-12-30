'use strict';
// OpenAPI 문서(frontend-vanilla-js/developers/openapi.json)를 /developers/ 화면의 HTML 로 바꾼다.
// 빌드 시점에 만들어 넣으므로 화면은 스크립트 없이 읽히고, 문서 화면이 서버를 부를 일도 없다.
// 외부 문서 도구(Swagger UI 등)를 쓰지 않는 이유: 런타임 의존성과 CSP 예외를 늘리지 않으려는 것이다
// 다른 언어의 화면을 만들 때는 문구를 옮기는 함수(say)를 받는다. 원본의 설명과 여기서 붙이는 이름표가 함께 옮겨진다

import { escapeHtml as esc } from './escape-html.mjs';

const METHODS = ['get', 'post'];

export const slug = (method, path) => `${method}-${path.replace(/^\/api\//, '').replace(/[^a-z0-9]+/g, '-')}`;

// $ref 를 한 단계씩 따라가 실제 정의를 돌려준다
const resolve = (spec, node) => {
  let current = node;
  while (current && typeof current.$ref === 'string') {
    current = current.$ref.slice(2).split('/').reduce((at, key) => at?.[key], spec);
  }
  return current ?? {};
};

const same = (text) => text;

const typeOf = (spec, raw, say) => {
  const schema = resolve(spec, raw);
  if (schema.oneOf) return schema.oneOf.map((option) => typeOf(spec, option, say)).join(say(' 또는 '));
  if (schema.const !== undefined) return `"${schema.const}"`;
  if (schema.enum) return schema.enum.map((value) => `"${value}"`).join(' | ');
  if (schema.type === 'array') return say('{0} 배열').replace('{0}', typeOf(spec, schema.items ?? {}, say));
  if (schema.format) return `${schema.type}(${schema.format})`;
  return schema.type ?? say('값');
};

const table = (caption, head, rows) => `
              <div class="kms-table-wrap" role="region" aria-label="${esc(caption)}" tabindex="0">
                <table class="kms-table api-table">
                  <caption class="visually-hidden">${esc(caption)}</caption>
                  <thead><tr>${head.map((label) => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead>
                  <tbody>${rows.map((cells) => `
                    <tr><th scope="row">${cells[0]}</th>${cells.slice(1).map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}
                  </tbody>
                </table>
              </div>`;

const fieldRows = (spec, raw, say) => {
  const schema = resolve(spec, raw);
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties ?? {}).map(([name, property]) => {
    const field = resolve(spec, property);
    return [`<code>${esc(name)}</code>`, esc(typeOf(spec, property, say)), say(required.has(name) ? '필수' : '선택'), esc(say(field.description ?? ''))];
  });
};

const operation = (spec, path, method, op, say) => {
  const id = slug(method, path);
  const title = `${method.toUpperCase()} ${path}`;
  const parts = [`
            <article class="api-op" aria-labelledby="${id}">
              <h3 id="${id}"><span class="api-method">${method.toUpperCase()}</span> <code>${esc(path)}</code></h3>
              <p class="api-summary">${esc(say(op.summary))}${(op.security ?? spec.security ?? []).length ? ` <span class="api-auth">${say('로그인 필요')}</span>` : ''}</p>
              <p>${esc(say(op.description ?? ''))}</p>`];

  const parameters = (op.parameters ?? []).map((raw) => resolve(spec, raw));
  if (parameters.length) {
    parts.push(table(`${title} ${say('쿼리 매개변수')}`, ['매개변수', '형식', '필수', '설명'].map(say), parameters.map((p) => [`<code>${esc(p.name)}</code>`, esc(typeOf(spec, p.schema ?? {}, say)), say(p.required ? '필수' : '선택'), esc(say(p.description ?? ''))])));
  }

  const [bodyType, body] = Object.entries(op.requestBody?.content ?? {})[0] ?? [];
  if (body) {
    const rows = fieldRows(spec, body.schema, say);
    const plain = resolve(spec, body.schema);
    parts.push(`
              <p class="api-label">${say('요청 본문')} <code>${esc(bodyType)}</code></p>`);
    parts.push(rows.length ? table(`${title} ${say('요청 본문')}`, ['필드', '형식', '필수', '설명'].map(say), rows) : `
              <p class="dim">${esc(typeOf(spec, plain, say))}${plain.maxLength ? say(', 최대 {0}자').replace('{0}', plain.maxLength.toLocaleString('ko-KR')) : ''}</p>`);
  }

  const responses = Object.entries(op.responses ?? {}).map(([status, raw]) => {
    const response = resolve(spec, raw);
    const errors = raw['x-errors'] ?? response['x-errors'] ?? [];
    const headers = Object.keys(response.headers ?? {});
    const detail = [esc(say(response.description ?? ''))];
    if (errors.length) detail.push(`error: ${errors.map((code) => `<code>${esc(code)}</code>`).join(' ')}`);
    if (headers.length) detail.push(`${say('헤더')}: ${headers.map((name) => `<code>${esc(name)}</code>`).join(' ')}`);
    return [`<code>${esc(status)}</code>`, detail.join('<br />')];
  });
  parts.push(table(`${title} ${say('응답')}`, ['상태', '내용'].map(say), responses));
  parts.push(`
            </article>`);
  return parts.join('');
};

// 태그 순서대로 길을 묶는다. 목차와 본문이 같은 목록에서 나오게 한 곳에서 만든다.
// 다른 프로그램에서 키로 부르는 길(/api/v1/)의 묶음은 맨 앞에 둔다. 문서를 찾아온 사람이 먼저 찾는 것이다
const external = (group) => group.operations.length > 0 && group.operations.every(({ path }) => path.startsWith('/api/v1/'));
export const groupsOf = (spec) => (spec.tags ?? []).map((tag, index) => ({
  id: `group-${index + 1}`,
  tag,
  operations: Object.entries(spec.paths).flatMap(([path, item]) => METHODS.filter((method) => item[method]?.tags?.includes(tag.name)).map((method) => ({ path, method, op: item[method] }))),
})).sort((a, b) => Number(external(b)) - Number(external(a)));

export const renderApiIndex = (spec, say = same) => groupsOf(spec).map((group) => `
          <li><a class="kms-toc__link" href="#${group.id}">${esc(say(group.tag.name))}</a></li>`).join('');

// 키로 부르는 길을 "키로 부르기" 안내 바로 아래에 한 줄씩 적어 상세로 바로 가게 한다
export const renderApiExternal = (spec, say = same) => `            <ul class="api-quick" aria-label="${say('API 키로 호출하는 기능')}">${groupsOf(spec).filter(external).flatMap((group) => group.operations).map(({ path, method, op }) => `
              <li><a href="#${slug(method, path)}"><span class="api-method">${method.toUpperCase()}</span> <code>${esc(path)}</code></a> <span>${esc(say(op.summary))}</span></li>`).join('')}
            </ul>`;

export const renderApiReference = (spec, say = same) => groupsOf(spec).map((group) => `
          <section class="kms-panel" aria-labelledby="${group.id}">
            <h2 id="${group.id}">${esc(say(group.tag.name))}</h2>
            <p>${esc(say(group.tag.description ?? ''))}</p>${group.operations.map(({ path, method, op }) => operation(spec, path, method, op, say)).join('')}
          </section>`).join('\n');

export const renderSchemas = (spec, say = same) => Object.entries(spec.components?.schemas ?? {}).map(([name, schema]) => {
  const rows = fieldRows(spec, schema, say);
  if (!rows.length) return '';
  return `
            <article class="api-op" aria-labelledby="schema-${name.toLowerCase()}">
              <h3 id="schema-${name.toLowerCase()}"><code>${esc(name)}</code></h3>${schema.description ? `
              <p>${esc(say(schema.description))}</p>` : ''}${table(`${name} ${say('필드')}`, ['필드', '형식', '필수', '설명'].map(say), rows)}
            </article>`;
}).join('');
