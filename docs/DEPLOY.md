# 소개 페이지 배포

`site/`의 소개 페이지와 체험 페이지(`/try/`)를 Cloudflare Workers 정적 자산으로 배포합니다. 저장소는 비공개로 두고, 페이지만 공개 주소(`https://a11y-lens.<계정 서브도메인>.workers.dev`)로 열립니다. 데스크톱 앱과 CLI는 배포 대상이 아닙니다.

## 비용

| 항목 | 무료 범위 | 이 구성의 사용량 |
| --- | --- | --- |
| Cloudflare Workers Free | 정적 자산 요청은 횟수 제한 없이 무료. Worker 스크립트 호출만 하루 10만 건 제한 | Worker 스크립트를 두지 않으므로 해당 없음 |
| GitHub Actions(비공개 저장소) | 계정 플랜의 월 무료 시간 | 배포 1회 1분 안팎. `site/`·`packages/core/src/` 등 페이지에 들어가는 파일이 바뀐 `main` 반영 때만 실행 |

비용이 생기는 자리는 세 곳뿐이고, 기본값으로는 모두 막혀 있습니다.

- GitHub Actions 지출 한도(Settings → Billing → Budgets)를 0달러보다 올린 경우. 기본값 0달러에서는 무료 시간을 넘기면 작업이 멈출 뿐 청구되지 않습니다
- Cloudflare에서 Workers Paid로 올린 경우. Free 플랜은 카드 없이 쓰며 한도를 넘으면 요청이 거절될 뿐입니다
- 도메인을 사는 경우. `workers.dev` 주소는 무료입니다

배포 작업은 Electron 바이너리를 받지 않습니다. 체험 페이지에 필요한 `packages/core`만 빌드하고, `scripts/build-site.mjs`가 core 산출물과 axe-core를 `dist/site/engine/`에 모은 뒤 고정 버전 `wrangler`로 올립니다.

## 흐름

| 단계 | 무엇이 도나 |
| --- | --- |
| 기능 브랜치 → `dev` PR | `검사` 워크플로가 페이지를 빌드하고 a11y-lens CLI로 명암비·접근성을 검사합니다. 미달이면 실패합니다 |
| `dev` → `main` 머지 | `소개 페이지 배포` 워크플로가 Cloudflare에 배포합니다 |
| 수동 | Actions 탭에서 `소개 페이지 배포`를 `main`으로 실행합니다 |

`dev`의 중간 상태는 배포하지 않습니다. 미리보기 주소(`preview_urls`)도 꺼 두었습니다.

## 처음 한 번 할 일

1. **Cloudflare 계정**을 만들고 대시보드의 Workers & Pages에 한 번 들어갑니다. 이때 `workers.dev` 서브도메인이 정해집니다.
2. **계정 ID**를 복사합니다. 대시보드 Workers & Pages 화면 오른쪽 또는 계정 홈의 Account ID입니다.
3. **API 토큰**을 만듭니다. My Profile → API Tokens → Create Token → `Edit Cloudflare Workers` 템플릿을 고르고, 계정 범위를 본인 계정 하나로 좁힙니다.
4. **GitHub 시크릿**을 넣습니다. 저장소 Settings → Secrets and variables → Actions → New repository secret

   | 이름 | 값 |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | 3번의 토큰 |
   | `CLOUDFLARE_ACCOUNT_ID` | 2번의 계정 ID |

5. 이 변경이 `main`에 반영되면 첫 배포가 돕니다. 이미 반영됐다면 Actions → `소개 페이지 배포` → Run workflow로 실행합니다. 로그 끝에 배포 주소가 찍힙니다.

시크릿이 비어 있으면 배포 작업은 `시크릿 확인` 단계에서 이유를 적고 멈춥니다.

## 로컬에서 배포

```bash
npx --yes wrangler@4.156.0 login   # 브라우저로 Cloudflare 로그인
pnpm site:deploy                   # 빌드 후 배포
```

배포 없이 결과만 보려면 `pnpm site:build` 후 `dist/site/`를 열거나 `npx --yes wrangler@4.156.0 deploy --dry-run`으로 올라갈 파일을 확인합니다.

## 공개 범위

페이지는 공개 주소입니다. 저장소 링크·Supabase 설정·고객사 정보는 넣지 않습니다. 보는 사람을 제한하려면 Cloudflare Zero Trust의 Access(무료 플랜 50명까지)로 이메일 인증을 앞에 붙일 수 있습니다. 구직용 공개 페이지라면 붙이지 않습니다.

도메인을 연결하려면 Cloudflare에 등록된 도메인에서 Workers의 Custom Domains로 추가합니다. `wrangler.jsonc`의 `workers_dev`는 그대로 두어도 됩니다.

## 체험 페이지의 구조

`/try/`는 붙여넣은 HTML을 `sandbox="allow-scripts"` 프레임(`/try/runner.html`)에 띄우고, 부모가 `AUDIT`·`RUN_AXE`의 소스를 넘겨 그 안에서 돌립니다. CLI의 `page.evaluate`, 데스크톱의 격리 월드 주입과 같은 "직렬화해서 넘기는" 길이라 판정은 셋이 같습니다.

- 프레임은 출처가 없어 체험 페이지나 다른 저장소에 손대지 못합니다.
- 붙여넣은 HTML의 스크립트와 인라인 이벤트는 실행하지 않고, 외부 그림·글꼴도 불러오지 않습니다(`runner.html`의 CSP).
- 입력과 결과는 서버로 보내지 않습니다. 대조는 같은 창의 직전 검사와만 합니다.

## 체험판의 나머지 화면

| 주소 | 화면 | 규칙이 있는 자리 |
| --- | --- | --- |
| `/try/` | 검사 스튜디오 · 재검수 비교 | `packages/core` (`suggestColor` · `suggestBacking` · `diff` · `recheck`) |
| `/first-click/` | 첫클릭 테스트 | `site/lib/first-click.js` |
| `/reference/` | 코드 레퍼런스 · 시안 비교. ZIP · 폴더 · 파일을 끌어다 놓거나 골라 올린다 | `site/lib/code-scan.js` · `site/lib/image-compare.js` · `site/lib/zip.js` · `site/lib/limits.js`(올리는 한도) |
| `/contrast/` | 명암비 계산 | `packages/core` (`contrastRatio` · `suggestColor`), 입력 읽기는 `site/lib/contrast-tool.js` |
| `/checklist/` | 수동 점검표 | `site/lib/checklist.js` |
| `/guide/` | 사용 안내 · 기록 삭제 | `site/lib/store.js` |

- 화면 코드(각 폴더의 `.js`)는 그리기와 입력만 하고, 집계·분석 규칙은 `site/lib/`에 둡니다. `scripts/test/site-lib.test.mjs`가 화면 없이 경계를 봅니다.
- 메뉴는 `site/_partials/nav.html` 한 벌이고, `scripts/build-site.mjs`가 각 페이지의 `<!-- @nav -->` 자리에 끼우며 현재 위치(`aria-current`)를 넣습니다. `site/`를 빌드 없이 그대로 열면 메뉴가 보이지 않습니다.
- 색은 `site/site.css`의 토큰이 맡습니다. 밝은 테마가 기본이고 기기가 어두운 테마면 데스크톱(`DESIGN.md`)과 같은 색으로 바뀝니다. 두 테마 모두 `AUDIT`으로 미달이 없는지 확인했습니다. CI의 자체 검사는 밝은 테마만 봅니다.
- 새 의존성은 없습니다. 코드 레퍼런스는 파서 라이브러리 대신 작은 어휘 분석기로 읽고, 고른 코드는 실행하지 않습니다.
- 재검수 비교의 "요소 재확인"은 `runner.js`가 직전에 걸렸던 선택자가 수정본에 남아 있는지 재서 넘긴 값으로 가릅니다. 고쳐진 자리의 실측값도 같은 `AUDIT`으로 잽니다.
- 모든 페이지의 CSP는 `connect-src 'none'`입니다. 고른 파일과 입력은 서버로 가지 않습니다.
- `pnpm site:test`가 규칙 34건과 브라우저 시나리오 11건을 돌립니다. CI의 "소개 페이지 자체 검사" 단계에서도 함께 돕니다.

## 로그인을 붙일 때

로그인은 붙일 예정입니다. 무료 범위 안에서 붙이는 길과 지금 구조에서 이어 붙일 자리입니다.

- 인증은 데스크톱과 같은 Supabase Auth(GitHub·Google OAuth)를 브라우저 클라이언트로 씁니다. 공개 키(`anon`)만 페이지에 두고, 격리는 `db/schema.sql`의 RLS가 맡습니다.
- 저장할 값은 `try.js`의 `buildReport()`가 만드는 보고서입니다. CLI JSON과 같은 뼈대라 그대로 보낼 수 있습니다. 데스크톱 원칙대로 수치·선택자만 저장하고 붙여넣은 HTML 원문은 저장하지 않습니다.
- `latest`(직전 검사)를 계정의 이력 조회로 바꾸면 1차·2차 대조가 창을 닫아도 이어집니다.
- 브라우저에 남기는 기록은 `site/lib/store.js`의 `read`·`write`·`clear`만 거칩니다. 첫클릭 응답을 계정에 모으려면 이 모듈을 계정 저장소로 갈아 끼우고, 표를 만들 때 RLS와 정책을 같은 커밋에 넣습니다.
- 페이지의 CSP에 Supabase 주소를 `connect-src`로 더해야 합니다. 지금은 `connect-src 'none'`으로 막혀 있습니다.
- OAuth 리디렉션 주소에 배포 주소(`https://a11y-lens.<서브도메인>.workers.dev/try/`)를 Supabase 대시보드에 추가합니다.
