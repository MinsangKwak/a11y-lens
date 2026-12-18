# A11y Lens

A11y Lens는 웹 화면의 명암비와 접근성 문제를 찾아 **수정 요청서**로 만들고, 수정본을 다시 넣으면 **실제로 해결됐는지 대조**해 주는 웹 도구입니다. 찾기, 수정 요청, 재확인으로 이어지는 검수 왕복을 줄입니다.

**[검사해 보기](https://a11y-lens.minsangkwak.com/try/)** · [예제 결과 보기](https://a11y-lens.minsangkwak.com/try/?kind=sample&view=structure) · [만든 방식](https://a11y-lens.minsangkwak.com/about/) · [API 문서](https://a11y-lens.minsangkwak.com/developers/)

## 결정과 결과

혼자 기획·개발·운영하는 서비스입니다. 아래 표는 당시의 제약, 고른 방법, 저장소 테스트로 확인한 결과를 짝지어 보여 줍니다. 측정 근거는 [불변 조건 문서](project/docs/INVARIANTS.md)에 있습니다.

| 문제 | 결정 | 확인한 결과 |
| --- | --- | --- |
| 납품 전 화면에는 공개되지 않은 내용이 있다 | 판정을 브라우저에서 끝낸다. 원본은 이용자가 저장을 켜고 동의했을 때만 서버로 간다 | 서버가 필요 없는 화면은 CSP로 서버 연결을 막았다 |
| 올린 ZIP은 크기를 속일 수 있다 | 목록만 먼저 읽어 한도를 확인하고, 푸는 중에도 다시 센다. `../` 경로는 ZIP 안의 항목만 가리킨다 | 깨뜨린 ZIP과 임의 바이트를 넣어도 안내할 수 있는 오류로만 끝난다 |
| 남이 만든 HTML을 연다 | 출처가 없는 샌드박스 프레임에서 해석하고 스크립트를 실행하지 않는다 | 공격 문서가 코드를 돌리거나 바깥을 부르지 못함을 실제 브라우저에서 확인한다 |
| 서버가 남의 주소를 대신 연다 | 공개 도메인·표준 포트·DNS 응답을 확인하고 리다이렉트마다 다시 확인한다 | IPv4 `/24` 대역 16,777,216개 전부를 IANA 특수 대역표와 대조했다 |
| 서버 실수 하나가 전체 계정으로 번질 수 있다 | Worker는 비밀 키 없이 공개 키와 이용자 세션으로만 DB에 접근한다 | 계정 간 격리를 RLS 정책과 DB 함수가 맡고 실제 PostgreSQL에서 시험한다 |
| 로그인 수단마다 계정이 생기면 기록과 한도가 흩어진다 | GitHub·카카오를 한 계정에 연결하고, 새로 로그인하면 이전 로그인을 끊는다 | 밀려난 로그인은 DB 정책에서 읽기까지 막힌다 |
| 실패한 검사가 횟수를 깎으면 안 된다 | 문서를 실제로 받은 뒤에만 차감한다 | 32개 계정이 같은 주소를 동시에 요청하면 1건만 렌더링하고 나머지 횟수는 그대로다 |
| 판정할 수 없는 자리가 있다 | 추정하지 않고 `undeterminable`로 따로 센다 | 자동 검사가 닿지 않는 항목은 점수에서 빼고 사람이 확인할 목록으로 남긴다 |
| 반투명한 면 위의 글자는 검사 엔진이 바탕색을 정하지 못한다 | 글자를 숨긴 화면을 찍어 글자 뒤의 실제 픽셀로 명암비를 다시 잰다 | 화면 40개(20개 × 한국어·영어)의 최저 명암비가 밝은 색 5.02:1, 어두운 색 5.45:1 |
| 화면 스타일이 프로젝트마다 따로 자란다 | 직접 만든 design-guide의 CSS 키트(토큰 · 컴포넌트 · 유리 면 테마)를 고치지 않고 가져다 쓴다 | 변수 밖의 색 · 간격 · 글자 크기는 `pnpm lint`가 막는다 |
| 한국어를 읽지 못하는 사람도 본다 | 번역 사전으로 빌드가 영어 화면을 함께 만든다. 주소는 하나이고 고른 언어는 쿠키에 둔다 | 번역이 빠진 문장이 있으면 테스트가 실패한다 |
| 혼자 오래 운영해야 한다 | 상시 서버, 프레임워크, 번들러를 두지 않는다. 판정 엔진은 외부 의존성이 없다 | 배포 빌드 1.5초, `main` 반영 시 자동 배포 |

**속성 테스트로 찾은 것.** 무작위 입력과 전수 확인으로 사례 테스트가 놓친 반례 9건을 찾아 고쳤습니다.

| 측정 대상 | 이전 | 이후 |
| --- | --- | --- |
| 형제 요소 2만 개 문서 검사 | 66.7초 | 0.3초 |
| 동영상이 든 문서 검사 | 10.1초 | 0.1초 |
| 배포 빌드 | 3.4초 | 1.5초 |

**운영 지표.** 방문과 검사 건수는 공개 뒤 석 달 동안 집계해 이 자리에 싣습니다. 아직 실을 숫자가 없습니다.

## 할 수 있는 일

- **세 가지 입력을 검사합니다.** 공개 주소, HTML 붙여넣기, ZIP 파일. 스크립트로 그려지는 화면은 서버의 격리된 브라우저에서 렌더링한 뒤 검사합니다.
- **요소별 근거와 수정 요청서를 만듭니다.** 선택자, 측정한 명암비, 기준, 추천색을 주고, 수정본을 다시 넣으면 해결된 항목과 남은 항목을 나눕니다.
- **한국어와 영어로 봅니다.** 처음에는 영어로 열리고 머리 메뉴의 KO · EN 전환으로 바꿉니다. 밝은 색과 어두운 색을 고를 수 있습니다.
- **KWCAG 2.2 검사항목 33개에 대응시킵니다.** 제목·랜드마크, Tab 순서, 터치 영역, 320px 화면 폭도 함께 봅니다.

## 기술 스택과 구조

| 구간 | 쓰는 것 | 폴더 |
| --- | --- | --- |
| 화면 | HTML · CSS · JavaScript(ES 모듈), design-guide CSS 키트(Liquid Glass 테마), 한국어 · 영어 | `frontend-vanilla-js/` |
| 서버 | Cloudflare Workers, Browser Rendering | `backend-cloudflare-workers/` |
| 데이터 · 로그인 | Supabase(PostgreSQL · RLS · pg_cron), GitHub · 카카오 OAuth(PKCE) | `backend-cloudflare-workers/supabase/` |
| 판정 엔진 · CLI | TypeScript, Playwright, axe-core | `project/engine-typescript/` |
| 테스트 | `node:test`, Playwright, 속성 테스트, PostgreSQL | `project/tests/` |

![A11y Lens 내부 구조. 저장소의 frontend-vanilla-js, backend-cloudflare-workers, project 세 폴더가 방문자의 브라우저, Cloudflare Worker, Supabase 중 어느 자리에서 쓰이는지와 main 반영 뒤 배포 순서를 보여 준다.](project/docs/assets/internal-structure.png)

## AI 활용 기준

코드·테스트·문서 초안은 AI 코딩 도구(Claude Code)로 작성하고, 무엇을 만들지와 무엇을 내보낼지는 직접 정합니다.

| 구분 | 맡은 쪽 |
| --- | --- |
| 문제 정의와 기능 범위 | 직접. 실무에서 손으로 돌리던 검수 왕복(찾기 → 수정 요청 → 재확인)에서 출발 |
| 판정 기준 | 직접. KWCAG 2.2 항목 대응, 일반 글자·큰 글자 분기, 판정 불가(`undeterminable`) 처리 |
| 화면 흐름과 디자인 | 직접. design-guide 키트의 컴포넌트와 변수로 구성 |
| 코드·테스트·문서 초안 | AI가 작성하고 직접 검토 |
| 병합과 배포 | 직접. AI가 쓴 코드도 `pnpm verify`와 `pnpm site:test`를 통과한 PR만 병합 |

AI가 쓴 커밋에는 `Co-Authored-By` 표시가 남습니다. README의 수치는 저장소 테스트와 측정 기록([불변 조건 문서](project/docs/INVARIANTS.md))으로 확인한 값만 싣습니다.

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
