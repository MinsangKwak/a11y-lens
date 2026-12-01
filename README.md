# A11y Lens

A11y Lens는 웹 화면의 명암비와 접근성 문제를 찾아 수정 요청서를 만드는 웹 도구입니다. 퍼블리셔가 납품받은 HTML에서 문제가 있는 요소를 찾고, 고친 파일을 다시 열어 같은 문제가 해결됐는지 확인할 수 있습니다.

## 검사해 보기

[웹 검사 시작](https://a11y-lens.minsangkwak.com/try/) · [문서 구조 검토 예제](https://a11y-lens.minsangkwak.com/try/?kind=sample&view=structure)

1. **검사 시작**에서 명암비와 접근성 규칙 중 확인할 항목을 고릅니다.
2. **사이트 주소**에 검사할 공개 URL을 입력합니다. 로그인과 동의 후, React 등의 스크립트로 본문을 만드는 페이지는 서버의 격리된 브라우저에서 먼저 엽니다. 해시로 화면을 고르는 주소는 `#home`까지 입력하세요. 예제나 HTML 붙여넣기로도 검사할 수 있습니다.
3. **결과**에서 요소별 선택자, 측정값, 기준과 수정 제안을 확인하고 수정 요청서를 복사합니다. 그림이나 그라데이션 위의 글자처럼 수치를 낼 수 없는 항목은 사람이 확인할 목록에 모입니다.
4. 결과의 **문서 구조·키보드·입력 서식 살펴보기**에서 제목, 랜드마크, 이미지 대체 텍스트, 예상 Tab 순서, 폼 이름, 표 머리글과 작은 조작 대상을 확인합니다. 미리보기에서 320px 화면 폭과 넓은 텍스트 간격을 적용해 잘림·겹침을 확인할 수 있습니다.
5. 현재 화면의 자동 검사 결과와 수정 전후 대조는 **HTML 보고서 받기**로 내려받아 전달하거나 인쇄합니다.
6. 수정본으로 다시 검사하면 이전 결과와 비교할 수 있습니다. 요소 자체가 사라지거나 선택자가 바뀐 경우에는 해당 요소를 다시 확인합니다.

| 함께 쓰는 도구 | 용도 |
| --- | --- |
| 명암비 계산 | 글자색과 배경색을 입력해 명암비를 비교하고 추천색을 확인합니다. |
| 수동 점검표 | 키보드 사용과 읽기 순서처럼 직접 확인할 16개 항목을 검토하고, 판정과 메모를 Markdown으로 내려받습니다. |
| 코드 레퍼런스·시안 비교 | 파일에서 버튼과 팝업의 구현 위치를 찾거나 시안과 구현 캡처를 겹쳐 봅니다. |
| 첫클릭 테스트 | 질문과 목표 영역을 정하고 이 브라우저에서 첫 선택을 기록합니다. |
| 최근 작업 | 이 브라우저에 남은 최근 검사 요약 12개를 찾고 같은 탭의 마지막 상세 결과를 이어 봅니다. |
| 화면 구조 검토 | 포커스 순서 번호, 스크린리더 읽기 순서, 대체 텍스트 품질, 44px 미만 터치 영역을 모으고 색각 보기로 색약에서의 화면을 봅니다. |
| KWCAG 항목별 결과·점수 | 자동 검사 결과를 KWCAG 2.2 검사항목 33개에 대응시키고 통과율을 점수로 보여 줍니다. 자동 검사가 닿지 않는 항목은 사람이 확인할 항목으로 남깁니다. |
| 제출용 보고서·개선 보드 | 표지가 있는 보고서를 브라우저 인쇄로 PDF로 만들고, 걸린 항목에 담당자와 상태를 붙여 이 브라우저에서 관리합니다. |
| 공유 링크·배지·API 키·재검사 목록 | 로그인한 계정에서 읽기 전용 링크와 점수 배지, 읽기 전용 API 키, 주마다 다시 검사할 주소 목록을 씁니다. |

## 파일과 검사 결과

주소 검사는 처음 받은 HTML 또는 Cloudflare Browser Run이 렌더링한 HTML과 적용 가능한 스타일시트를 사용합니다. 판정은 방문자의 브라우저에서 수행합니다. 대상 서비스의 로그인 정보는 전달하지 않습니다. 메뉴를 누르거나 대화상자를 연 상태를 검사하려면 [렌더링된 화면 가져오기](https://a11y-lens.minsangkwak.com/try/?source=rendered)를 사용할 수 있습니다. HTML·ZIP의 기본 검사는 방문자의 브라우저 안에서 실행됩니다.

주소 검사 기록에는 호스트·경로와 집계 수치를 저장합니다. 파일 검사에서 로그인한 이용자가 원본 저장에 따로 동의한 경우에는 파일도 계정에 보관합니다. 계정에 남은 기록과 이 브라우저의 작업 기록은 각각 삭제할 수 있습니다. [보관 한도와 삭제 절차](project/docs/DEPLOY.md)

## 구조와 설계

![A11y Lens 내부 구조. 저장소의 frontend-vanilla-js, backend-cloudflare-workers, project 세 폴더가 방문자의 브라우저, Cloudflare Worker, Supabase 중 어느 자리에서 쓰이는지와 main 반영 뒤 배포 순서를 보여 준다.](project/docs/assets/internal-structure.png)

같은 내용을 글자로 읽을 수 있는 흐름도입니다.

```mermaid
flowchart LR
  subgraph 브라우저
    page[검사 화면<br>frontend-vanilla-js/]
    frame[샌드박스 프레임<br>대상 문서 해석]
    engine[판정 엔진<br>project/engine-typescript]
    page --> frame --> engine
  end
  subgraph Cloudflare
    assets[정적 자산]
    worker[Worker<br>backend-cloudflare-workers/]
    render[Browser Run<br>동적 화면 렌더링]
    worker --> render
  end
  db[(Supabase PostgreSQL<br>backend-cloudflare-workers/supabase/)]
  cli[명령줄 도구<br>project/engine-typescript/cli] --> engine
  page -- 화면 --> assets
  page -- 로그인 · 주소 검사 · 기록 --> worker
  worker -- 이용자 세션 --> db
```

배포는 GitHub Pages가 아니라 Cloudflare Worker 하나로 합니다. 저장소에서 운영 주소까지의 흐름과 연결된 서비스는 [배포 구성 그림](project/docs/DEPLOY.md#배포-구성)에 있습니다.

- **판정은 브라우저에서 합니다.** 서버는 주소 검사에 쓸 문서를 바이트로 전달하고, 판정 결과 중 집계 수치만 받습니다. HTML·ZIP 원본은 이용자가 계정 저장을 켜고 동의했을 때만 서버로 갑니다.
- **대상 문서는 실행하지 않습니다.** 출처가 없는 샌드박스 프레임에서 해석하고, 대상의 스크립트와 이벤트 핸들러를 막습니다.
- **서버는 비밀 키를 갖지 않습니다.** Worker는 공개 키와 이용자의 세션으로만 DB에 접근하고, 계정 간 격리는 RLS 정책과 DB 함수가 맡습니다.
- **주소 검사는 공개 주소만 엽니다.** 도메인·포트·DNS 응답을 확인하고 리다이렉트마다 다시 확인합니다. 사용량은 문서를 받은 뒤에만 차감합니다.
- **방문은 개인정보 없이 셉니다.** Worker가 날짜·경로·유입 표시별 횟수만 셉니다. Google Analytics 4는 동의한 브라우저에서만 불러오고, 내 계정·최근 작업·운영 현황·공유받은 결과에는 넣지 않습니다. 운영자만 `/admin/`에서 집계를 봅니다.
- **판정할 수 없는 자리는 추정하지 않습니다.** 단색으로 정할 수 없는 배경은 `undeterminable`로 따로 셉니다.

API의 요청·응답 형식은 [OpenAPI 3.1 문서](frontend-vanilla-js/developers/openapi.json)에 있고, 배포한 사이트의 [API 문서](https://a11y-lens.minsangkwak.com/developers/) 화면은 빌드할 때 이 파일에서 만듭니다. 문서의 길·메서드·오류 값이 Worker와 같은지는 `project/tests/api-docs.test.mjs`가 대조합니다. 설계 판단을 풀어 쓴 글은 [만든 방식](https://a11y-lens.minsangkwak.com/about/)에 있습니다.

## 기술 스택과 디렉터리

디렉터리 이름이 그 안에서 쓰는 기술입니다. 루트에는 세 폴더와 README, LICENSE만 둡니다.

| 디렉터리 | 기술 | 역할 |
| --- | --- | --- |
| `frontend-vanilla-js/` | HTML · CSS · JavaScript(ES 모듈). 프레임워크와 번들러 없음 | 검사 화면과 보조 도구. 빌드할 때 공통 내비게이션과 푸터를 합칩니다. |
| `backend-cloudflare-workers/` | Cloudflare Workers(JavaScript), Browser Rendering, Supabase(PostgreSQL · RLS · pg_cron) | `/api/*`의 로그인 교환, 주소 검사용 문서 가져오기, 계정 기록 중계, 방문 집계입니다. `wrangler.jsonc`는 배포 설정, `supabase/`는 DB 스키마·함수와 DB 테스트입니다. |
| `project/` | TypeScript, Node.js 22, pnpm 작업 공간, Playwright, axe-core, `node:test`, Markdown | 화면과 서버가 함께 쓰는 것을 모았습니다. 아래 표를 보세요. |
| `.github/` | GitHub Actions | 수동 실행 전용 검사·예비 배포 워크플로입니다. |

| `project/` 안 | 내용 |
| --- | --- |
| `engine-typescript/` | `core/`는 웹과 CLI가 공유하는 의존성 없는 TypeScript 판정 엔진(명암비 측정, axe 결과 정규화, 수정 전후 대조), `cli/`는 Playwright로 여러 URL을 실제 브라우저에서 검사해 JSON 보고서를 만드는 명령줄 도구입니다. |
| `tools/` | 웹 빌드, 로컬 서버, 글꼴 서브셋 스크립트입니다. |
| `tests/` | 웹 화면·Worker API·속성 테스트입니다. |
| `docs/` | 설계, 검증, 배포, 보안, 작업 지침 문서입니다. |
| `package.json` 등 | pnpm 작업 공간과 Node 버전입니다. 모든 `pnpm` 명령은 `project/`에서 실행합니다. |

| 구간 | 쓰는 것 |
| --- | --- |
| 배포 | Cloudflare Workers Builds가 `main` 반영 시 `project/`에서 `pnpm site:build` 후 `wrangler deploy` |
| 로그인 | Supabase Auth(GitHub·카카오 OAuth, PKCE) |
| 테스트 | `node:test`, Playwright, 속성 테스트, PostgreSQL |

환경 변수 파일(`.env`)은 쓰지 않습니다. 배포 설정은 `backend-cloudflare-workers/wrangler.jsonc`의 공개 값이 전부이고, DB 접속 주소는 `psql`을 실행할 때 셸에서만 넘깁니다. [보안 문서](project/docs/SECURITY.md)

## 검증

| 대상 | 방법 |
| --- | --- |
| 판정 엔진·CLI | 기준 경계 바로 위·아래 사례를 쌍으로 둔 단위 테스트 (`pnpm verify`) |
| 불변 조건 | 엔진·서버·화면이 기대는 성질을 무작위 입력과 전수 확인으로 검증하는 속성 테스트. 찾은 반례와 측정값은 [불변 조건 문서](project/docs/INVARIANTS.md)에 있습니다. |
| Worker API | 내부 주소 차단, 한도, 동시 요청, 렌더링 실패 시 사용량을 모의 서버로 확인 (`pnpm site:test`) |
| 웹 화면 | 로그인을 켠 빌드와 끈 빌드를 각각 만들어 Playwright로 주요 흐름을 조작 (`pnpm site:test`) |
| DB | 테스트용 PostgreSQL에서 실제 SQL로 한도·보관·계정 간 격리·삭제를 확인 (`backend-cloudflare-workers/supabase/test/web.test.sql`, `backend-cloudflare-workers/supabase/test/web-extras.test.sql`) |
| API 문서 | OpenAPI 문서와 Worker의 길·메서드·오류 값·한도를 대조 (`pnpm site:test`) |
| 방문 집계·운영 현황 | 세는 요청과 세지 않는 요청, 집계에 실리는 값, 운영자 전용 열람을 서버·DB·브라우저에서 확인 |
| 사이트 자체 | 빌드한 화면을 이 저장소의 CLI로 검사 |

## 로컬 실행

Node.js 22와 저장소의 `packageManager`에 명시한 pnpm을 사용합니다. 아래 명령은 계정 설정 없이 검사 화면을 엽니다. 마지막 명령이 출력하는 로컬 주소에 접속합니다.

```sh
cd project
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

명령줄 검사는 별도 계정 없이 실행됩니다. JSON 보고서의 `status`와 `errors`에는 각 URL에서 완료한 검사와 실패한 단계가 담깁니다. 종료코드 0은 검사 완료·기준 미달 없음, 1은 기준 미달 발견, 2는 잘못된 인자나 검사 실행 실패입니다.

```sh
cd project
pnpm build
pnpm exec playwright install --only-shell chromium
node engine-typescript/cli/dist/index.js https://example.com --json report.json
```

[화면 설계](project/docs/WEB_DESIGN.md) · [검증 방법](project/docs/CI.md) · [불변 조건](project/docs/INVARIANTS.md) · [웹 배포와 계정 설정](project/docs/DEPLOY.md) · [작업 지침](project/docs/AGENTS.md) · [보안 제보](project/docs/SECURITY.md) · [MIT 라이선스](LICENSE)
