# A11y Lens

웹 화면의 명암비와 접근성 문제를 찾아 **수정 요청서**로 만들고, 고친 파일을 다시 넣어 **실제로 해결됐는지 대조**하는 웹 도구입니다. 퍼블리셔와 QA가 납품받은 HTML을 검수하는 흐름에 맞췄습니다.

**[검사해 보기](https://a11y-lens.minsangkwak.com/try/)** · [예제 결과 보기](https://a11y-lens.minsangkwak.com/try/?kind=sample&view=structure) · [만든 방식](https://a11y-lens.minsangkwak.com/about/) · [API 문서](https://a11y-lens.minsangkwak.com/developers/)

## 할 수 있는 일

- **세 가지 입력을 검사합니다.** 공개 주소, HTML 붙여넣기, ZIP 파일. 스크립트로 그려지는 화면은 서버의 격리된 브라우저에서 렌더링한 뒤 검사합니다.
- **요소별로 근거를 보여 줍니다.** 선택자, 측정한 명암비, 기준, 추천색을 함께 주고 수정 요청서와 HTML 보고서로 내보냅니다.
- **수정본과 대조합니다.** 선택자를 기준으로 이전 결과와 비교해 해결된 항목, 남은 항목, 다시 확인할 항목을 나눕니다.
- **KWCAG 2.2 검사항목 33개에 대응시킵니다.** 자동 검사가 닿지 않는 항목은 점수에 넣지 않고 사람이 확인할 목록으로 남깁니다.
- **구조를 눈으로 검토합니다.** 제목·랜드마크, 예상 Tab 순서, 대체 텍스트, 44px 미만 터치 영역, 320px 화면 폭, 색각 보기.
- **보조 도구가 있습니다.** 명암비 계산, 수동 점검표 16항목, 시안 비교, 첫 클릭 테스트, 공유 링크와 점수 배지, 읽기 전용 API 키.

## 기술 스택

| 구간 | 쓰는 것 |
| --- | --- |
| 화면 | HTML · CSS · JavaScript(ES 모듈). 프레임워크와 번들러 없음 |
| 서버 | Cloudflare Workers, Browser Rendering |
| 데이터 · 로그인 | Supabase(PostgreSQL · RLS · pg_cron), GitHub · 카카오 OAuth(PKCE) |
| 판정 엔진 · CLI | TypeScript(외부 의존성 없음), Playwright, axe-core |
| 테스트 | `node:test`, Playwright, 속성 테스트, PostgreSQL |
| 배포 | `main` 반영 시 Cloudflare Workers Builds가 자동 배포 |

## 구조

![A11y Lens 내부 구조. 저장소의 frontend-vanilla-js, backend-cloudflare-workers, project 세 폴더가 방문자의 브라우저, Cloudflare Worker, Supabase 중 어느 자리에서 쓰이는지와 main 반영 뒤 배포 순서를 보여 준다.](project/docs/assets/internal-structure.png)

폴더 이름이 그 안에서 쓰는 기술입니다.

| 폴더 | 내용 |
| --- | --- |
| `frontend-vanilla-js/` | 검사 화면과 보조 도구 |
| `backend-cloudflare-workers/` | Worker(`/api/*`), 배포 설정, `supabase/`의 DB 스키마·RLS 정책·DB 테스트 |
| `project/` | `engine-typescript/`(웹과 CLI가 공유하는 판정 엔진, 명령줄 도구), `tools/`, `tests/`, `docs/` |

## 설계에서 지킨 것

- **판정은 브라우저에서 합니다.** 서버는 주소 검사용 문서를 전달하고 집계 수치만 받습니다. HTML·ZIP 원본은 이용자가 계정 저장을 켜고 동의했을 때만 서버로 갑니다.
- **대상 문서는 실행하지 않습니다.** 출처가 분리된 샌드박스 프레임에서 해석하고 스크립트와 이벤트 핸들러를 막습니다.
- **서버는 비밀 키를 갖지 않습니다.** Worker는 공개 키와 이용자의 세션으로만 DB에 접근하고, 계정 사이 격리는 RLS 정책과 DB 함수가 맡습니다.
- **주소 검사는 공개 주소만 엽니다.** 도메인·포트·DNS 응답을 확인하고 리다이렉트마다 다시 확인합니다.
- **판정할 수 없는 자리는 추정하지 않습니다.** 그림이나 그라데이션 위의 글자는 `undeterminable`로 따로 셉니다.
- **방문은 개인정보 없이 셉니다.** 날짜·경로·유입 표시별 횟수만 세고, Google Analytics 4는 동의한 브라우저에서만 불러옵니다.

## 검증

- **판정 엔진과 CLI**는 기준 경계 바로 위·아래 사례를 쌍으로 둔 단위 테스트로 확인합니다.
- **속성 테스트**가 엔진·서버·화면이 기대는 성질을 무작위 입력으로 검증합니다. 찾은 반례는 [불변 조건 문서](project/docs/INVARIANTS.md)에 있습니다.
- **웹 화면**은 로그인을 켠 빌드와 끈 빌드를 각각 만들어 Playwright로 주요 흐름을 조작합니다.
- **Worker API와 DB**는 내부 주소 차단, 한도, 동시 요청, 계정 간 격리, 삭제를 모의 서버와 실제 PostgreSQL에서 확인합니다.
- **API 문서**는 [OpenAPI 3.1 파일](frontend-vanilla-js/developers/openapi.json)과 Worker의 경로·메서드·오류 값을 테스트로 대조합니다.

## 로컬 실행

Node.js 22가 필요합니다. 계정 설정 없이 검사 화면이 열립니다.

```sh
cd project
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

명령줄 검사는 종료코드 0(기준 미달 없음), 1(기준 미달 발견), 2(실행 실패)로 끝납니다.

```sh
cd project
pnpm build
pnpm exec playwright install --only-shell chromium
node engine-typescript/cli/dist/index.js https://example.com --json report.json
```

전체 검증은 `pnpm verify`와 `pnpm site:test`입니다.

## 만든 사람

**곽민상** · 웹 접근성과 퍼블리싱에 강점이 있는 프론트엔드 개발자

[포트폴리오](https://kwakminsang.notion.site/overview) · [GitHub](https://github.com/MinsangKwak) · minsangwork0821@gmail.com

## 문서

[화면 설계](project/docs/WEB_DESIGN.md) · [검증 방법](project/docs/CI.md) · [불변 조건](project/docs/INVARIANTS.md) · [배포와 계정 설정](project/docs/DEPLOY.md) · [보안](project/docs/SECURITY.md) · [기여 안내](project/docs/CONTRIBUTING.md) · [MIT 라이선스](LICENSE)
