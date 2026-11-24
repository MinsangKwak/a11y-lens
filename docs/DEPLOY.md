# 소개 페이지 배포

`site/`의 소개 페이지와 체험판을 Cloudflare Workers 정적 자산으로, `worker/`의 주소 검사 서버를 같은 Worker 의 스크립트로 배포합니다. 저장소는 비공개로 두고, 페이지만 공개 주소(`https://a11y-lens.<계정 서브도메인>.workers.dev`)로 열립니다. 데스크톱 앱과 CLI는 배포 대상이 아닙니다.

## 비용

| 항목 | 무료 범위 | 이 구성의 사용량 |
| --- | --- | --- |
| Cloudflare Workers Free | 정적 자산 요청은 횟수 제한 없이 무료. Worker 스크립트 호출은 하루 10만 건, 호출마다 하위 요청 50건 · CPU 10ms | 스크립트는 `/api/`와 없는 주소에서만 돕니다. 주소 검사 한 번이 스크립트를 최대 14번(문서 1 + 스타일시트 12 + 결과 1) 부릅니다 |
| Supabase Free | 프로젝트 2개, DB 500MB, 월 활성 사용자 5만 명. 일주일 동안 요청이 없으면 프로젝트가 멈춤 | 계정 · 사용량 · 주소 검사 기록(계정당 최근 30건). 데스크톱과 같은 프로젝트를 씁니다 |
| Cloudflare Workers Builds | Free 플랜에 월 3,000분, 동시 1건, 한 번에 20분까지 | `main`에 반영될 때만 빌드 · 배포 1회 |
| GitHub Actions(비공개 저장소) | 계정 플랜의 월 무료 시간 | 자동으로는 쓰지 않습니다. 2026-11-23 에 계정 예산의 90% 를 써서 PR · push 마다 돌던 검사와 배포를 껐습니다. 두 워크플로는 직접 돌릴 때만 돕니다 |

Supabase 의 무료 한도 수치는 바뀔 수 있으니 프로젝트를 만들 때 요금 안내에서 다시 확인합니다.

비용이 생기는 자리는 네 곳뿐이고, 기본값으로는 모두 막혀 있습니다.

- GitHub Actions 지출 한도(Settings → Billing → Budgets)를 0달러보다 올린 경우. 기본값 0달러에서는 무료 시간을 넘기면 작업이 멈출 뿐 청구되지 않습니다
- Cloudflare에서 Workers Paid로 올린 경우. Free 플랜은 카드 없이 쓰며 한도를 넘으면 요청이 거절될 뿐입니다
- 도메인을 사는 경우. `workers.dev` 주소는 무료입니다
- Supabase 에서 Pro 로 올린 경우. Free 플랜은 카드 없이 쓰며 한도를 넘으면 요청이 거절되거나 프로젝트가 멈출 뿐입니다

배포 작업은 Electron 바이너리를 받지 않습니다. 체험 페이지에 필요한 `packages/core`만 빌드하고, `scripts/build-site.mjs`가 core 산출물과 axe-core를 `dist/site/engine/`에 모은 뒤 고정 버전 `wrangler`로 올립니다.

## 흐름

| 단계 | 무엇이 도나 |
| --- | --- |
| 기능 브랜치 → `dev` PR | 자동 검사는 없습니다. 올리기 전에 손에서 `pnpm verify`와 `pnpm site:test`를 돌리고 결과를 PR 에 적습니다 |
| `dev` → `main` 머지 | Cloudflare Workers Builds 가 `main`을 받아 빌드하고 배포합니다. GitHub Actions 는 쓰지 않습니다 |
| 예비 | Cloudflare 빌드가 막히면 Actions 탭에서 `소개 페이지 배포`를 `main`으로 직접 실행합니다(시크릿 필요, Actions 시간 사용) |

`dev`의 중간 상태는 배포하지 않습니다. 미리보기 주소(`preview_urls`)도 꺼 두었습니다.

## Cloudflare 가 직접 빌드하게 잇기

Cloudflare 대시보드에서 한 번 합니다.

1. Workers & Pages → `a11y-lens` → Settings → Builds → **Connect** 로 GitHub 저장소 `a11y-lens`를 잇습니다. GitHub 쪽에서는 "Cloudflare Workers & Pages" 앱에 이 저장소 하나만 허락합니다.
2. 빌드 설정을 넣습니다.

   | 칸 | 값 |
   | --- | --- |
   | Git branch | `main` |
   | Build command | `pnpm site:build` |
   | Deploy command | `npx --yes wrangler@4.156.0 deploy` |
   | Root directory | 비워 둠 |
   | Enable Preview Builds(Branch control) | **끔**. 켜면 `dev`와 기능 브랜치의 중간 상태가 올라갑니다 |
   | Build variables | `ELECTRON_SKIP_BINARY_DOWNLOAD` = `1`. 쓰지 않는 Electron(150MB)을 받지 않게 합니다 |

Node 버전은 `.node-version`(22), pnpm 버전은 `package.json`의 `packageManager`를 따릅니다. 대시보드의 Worker 이름은 `wrangler.jsonc`의 `name`과 같아야 합니다. 빌드는 테스트를 돌리지 않습니다 — 검증은 머지 전에 끝나 있어야 합니다.

## Actions 로 배포할 때(예비) 처음 한 번 할 일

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

페이지는 공개 주소입니다. 저장소 링크·고객사 정보는 넣지 않습니다. Supabase 주소와 공개 키는 서버 설정(`wrangler.jsonc`의 `vars`)에만 두고 페이지에는 싣지 않습니다. 로그인으로 넘어갈 때 주소창에 Supabase 주소가 보입니다. 보는 사람을 제한하려면 Cloudflare Zero Trust의 Access(무료 플랜 50명까지)로 이메일 인증을 앞에 붙일 수 있습니다. 구직용 공개 페이지라면 붙이지 않습니다.

도메인을 연결하려면 Cloudflare에 등록된 도메인에서 Workers의 Custom Domains로 추가합니다. `wrangler.jsonc`의 `workers_dev`는 그대로 두어도 됩니다.

## 체험 페이지의 구조

`/try/`는 붙여넣은 HTML과 ZIP 안의 화면을 `sandbox="allow-scripts"` 프레임(`/try/runner.html`)에 띄우고, 부모가 `AUDIT`·`RUN_AXE`의 소스를 넘겨 그 안에서 돌립니다. CLI의 `page.evaluate`, 데스크톱의 격리 월드 주입과 같은 "직렬화해서 넘기는" 길이라 판정은 셋이 같습니다.

- 프레임은 출처가 없어 체험 페이지나 다른 저장소에 손대지 못합니다.
- 붙여넣은 HTML의 스크립트와 인라인 이벤트는 실행하지 않고, 외부 그림·글꼴도 불러오지 않습니다(`runner.html`의 CSP).
- 붙여넣은 HTML 과 그 결과는 서버로 보내지 않습니다. 대조는 같은 창의 직전 검사와만 합니다.
- 주소 검사도 같은 프레임을 씁니다. 서버가 받아 온 문서를 프레임이 읽어 따로 받을 스타일시트를 알려 주고(`inspect`), 부모가 받아 온 스타일을 프레임이 `<style>`로 끼운 뒤 잽니다. 받아 온 문서를 부모 페이지에서 해석하지 않습니다.

## 체험판의 나머지 화면

| 주소 | 화면 | 규칙이 있는 자리 |
| --- | --- | --- |
| `/try/` | 검사 시작(범위 → 대상 → 결과) · ZIP 사이트 검사 · 재검수 비교 | `packages/core` (`suggestColor` · `suggestBacking` · `diff` · `recheck`) · `site/lib/zip.js` · `site/lib/zip-site.js` |
| `/first-click/` | 첫클릭 테스트 | `site/lib/first-click.js` |
| `/reference/` | 코드 레퍼런스 · 시안 비교. ZIP · 폴더 · 파일을 끌어다 놓거나 골라 올린다 | `site/lib/code-scan.js` · `site/lib/image-compare.js` · `site/lib/zip.js` · `site/lib/limits.js`(올리는 한도) |
| `/contrast/` | 명암비 계산 | `packages/core` (`contrastRatio` · `suggestColor`), 입력 읽기는 `site/lib/contrast-tool.js` |
| `/checklist/` | 수동 점검표 | `site/lib/checklist.js` |
| `/guide/` | 사용 안내 · 기록 삭제 | `site/lib/store.js` |
| `/history/` | 이 브라우저의 최근 요약 · 마지막 결과 이어보기 | `site/lib/work.js` · `site/lib/store.js` |
| `/try/`의 주소로 검사 | 주소 검사 · 동의 창 | `worker/lib/guard.js` · `worker/lib/fetcher.js` · `site/lib/remote.js` · `db/web.sql` |
| `/pricing/` · `/account/` | 무료 한도 · 사용량 · 기록 삭제 · 계정 삭제 | `worker/lib/plans.js` · `db/web.sql` |
| `/try/`의 "계정에 저장" · `/account/`의 저장한 검사 | 파일 · ZIP 검사의 요약과 원본 저장 · 내려받기 · 삭제 | `site/try/save.js` · `worker/index.js` · `db/web-files.sql` |

- 화면 코드(각 폴더의 `.js`)는 그리기와 입력만 하고, 집계·분석 규칙은 `site/lib/`에 둡니다. `scripts/test/site-lib.test.mjs`가 화면 없이 경계를 봅니다.
- 상단 메뉴는 `site/_partials/nav.html`, 푸터는 `site/_partials/footer.html` 한 벌이고, `scripts/build-site.mjs`가 각 페이지의 `<!-- @nav -->`·`<!-- @footer -->` 자리에 끼우며 현재 위치(`aria-current`)를 넣습니다. `site/`를 빌드 없이 그대로 열면 메뉴가 보이지 않습니다.
- 색은 `site/site.css`의 토큰이 맡습니다. 웹 서비스는 확정한 흰색·남색·블루 테마를 사용하며 데스크톱 테마와 분리합니다. 전체 화면을 실제 브라우저로 검증했는지는 해당 PR의 검증 결과를 확인합니다.
- 새 의존성은 없습니다. 코드 레퍼런스는 파서 라이브러리 대신 작은 어휘 분석기로 읽고, 고른 코드는 실행하지 않습니다.
- 재검수 비교의 "요소 재확인"은 `runner.js`가 직전에 걸렸던 선택자가 수정본에 남아 있는지 재서 넘긴 값으로 가릅니다. 고쳐진 자리의 실측값도 같은 `AUDIT`으로 잽니다.
- 페이지의 CSP는 `connect-src 'none'`이 기본입니다. 고른 파일과 입력은 서버로 가지 않습니다. 로그인이 켜진 빌드에서 서버를 부르는 세 화면(`/try/` · `/pricing/` · `/account/`)만 `'self'`로 열립니다.
- `pnpm site:test`가 규칙 37건, 서버 경계 33건, 작업 기록 8건, 브라우저 시나리오 27건을 돌립니다. 수동으로 실행한 CI의 "소개 페이지 자체 검사" 단계에서도 함께 돕니다.

## 주소 검사와 로그인

주소를 넣어 검사하는 기능은 서버를 거칩니다. 로그인한 계정으로만 쓰고, 어느 주소를 언제 검사했는지가 계정에 남습니다. **`wrangler.jsonc`의 `SUPABASE_URL`과 `SUPABASE_PUBLISHABLE_KEY`가 둘 다 있을 때만 켜집니다.** 비어 있으면 빌드가 주소 검사 · 요금제 · 내 계정 · 사용량 표시를 화면과 문구째 빼고, 서버도 `/api/`에 503 으로 답합니다. 없는 기능을 페이지가 있는 것처럼 말하는 상태가 생기지 않습니다.

### 흐름

| 단계 | 어디서 | 무엇을 |
| --- | --- | --- |
| 로그인 | `worker/` → Supabase Auth | PKCE 로 교환한 토큰을 `HttpOnly` · `Secure` · `SameSite=Lax` 쿠키에만 둡니다. 페이지의 스크립트는 토큰을 읽지 못합니다 |
| 동의 | `/try/`의 동의 창 → `web_agree` | 무엇이 서버로 가고 무엇이 얼마나 남는지 보여 준 뒤 받습니다. 동의문이 바뀌면 `CONSENT_VERSION`을 올려 다시 묻습니다 |
| 한도 확인 | `web_status` | 한도를 넘긴 계정으로는 바깥에 요청을 보내지 않습니다 |
| 문서 받기 | `worker/lib/fetcher.js` | 주소를 거르고, 이름이 가리키는 주소를 DNS 로 확인하고, 리다이렉트를 걸음마다 다시 거릅니다 |
| 차감 · 기록 | `web_begin_scan` | 문서를 받은 뒤에 한 트랜잭션에서 차감하고 호스트와 경로만 남깁니다. 받지 못한 검사는 세지 않습니다 |
| 스타일시트 | `web_use_asset` → `fetcher.js` | 검사 프레임이 문서를 읽어 알려 준 바깥 스타일시트를 12장까지 받습니다 |
| 판정 | 브라우저의 검사 프레임 | 붙여넣기 검사와 같은 `AUDIT` · `RUN_AXE`입니다. 서버는 판정하지 않습니다 |
| 결과 | `web_finish_scan` | 수치만 남깁니다. 선택자 · 글귀 · 화면은 보내지 않습니다 |

서버는 로그인한 사람의 토큰으로만 DB 를 부릅니다. `service_role` 키를 쓰지 않으므로 한도와 격리는 `db/web.sql`의 함수와 RLS 가 정합니다. 토큰을 꺼내 Supabase 를 직접 불러도 같은 한도에 걸립니다. 설정에 `service_role` · `sb_secret_` 키가 들어오면 서버는 로그인을 켜지 않습니다.

### 막는 것

| 무엇 | 어떻게 |
| --- | --- |
| 내부망 접근(SSRF) | `http` · `https`, 기본 포트, 공개된 이름만 받습니다. 숫자 주소(`0x7f.1` 같은 변형 포함), 내부망 이름, 주소에 든 계정을 거릅니다. 이름이 사설 · 루프백 · 링크 로컬(`169.254.169.254` 포함) · 문서용 주소를 하나라도 가리키면 막고, DNS 를 확인하지 못해도 막습니다 |
| 리다이렉트 우회 | 자동으로 따라가지 않습니다. 3번까지, 걸음마다 같은 검사를 다시 합니다 |
| 큰 응답 · 느린 응답 | 문서 2MB, 스타일시트 장당 512KB 에서 흐름을 끊습니다. 머리글부터 본문 끝까지 10초입니다 |
| 다른 형식 | 문서는 `text/html`, 스타일시트는 `text/css`만 받습니다 |
| 받아 온 문서의 실행 | 서버는 바이트로만 내려보내고(`application/octet-stream` · `nosniff`), 브라우저는 출처 없는 샌드박스 프레임 안에서만 해석합니다. 그 문서의 스크립트는 돌지 않습니다 |
| 대리 서버로 쓰기 | 로그인 · 동의 · 하루 한도가 있어야 문서를 받고, 스타일시트는 방금 시작한 자기 검사에 딸린 것만 5분 안에 12장까지입니다 |
| 다른 사이트가 보낸 요청(CSRF) | `SameSite=Lax` 쿠키에 더해 POST 의 `Origin`을 직접 봅니다 |
| 로그인 뒤 남의 사이트로 넘기기 | 돌아갈 자리는 정해 둔 세 화면뿐입니다 |

### 한계

- **실제 Supabase 와 붙여 본 적이 없습니다.** 로그인 교환과 DB 호출은 가짜 서버(`scripts/test/fake-supabase.mjs`)로, DB 함수는 빈 Postgres 로 따로 확인했습니다. 설정을 넣은 뒤 아래 "켠 뒤 확인"을 사람이 한 번 해야 합니다.
- DNS 를 확인한 뒤 답이 바뀌는 틈(DNS 리바인딩)은 남습니다. Worker 의 `fetch`는 붙을 주소를 고정할 수 없습니다. Worker 는 Cloudflare 의 망에서 돌아 이 프로젝트의 내부망이 따로 없으므로 닿을 내부 자원은 없습니다.
- 실제 브라우저로 열지 않습니다. 스크립트가 그리는 화면, 로그인 뒤의 화면, `@import`로 불러오는 스타일은 재지 못합니다. 못 잰 것은 결과 위에 적고 통과로 세지 않습니다.
- 대상 사이트가 Cloudflare 의 요청을 막으면 받지 못합니다.

### 켜는 순서

1. **Supabase 프로젝트**를 만듭니다(데스크톱용이 있으면 그것을 씁니다). SQL Editor 에서 `db/schema.sql`, `db/web.sql` 순으로 실행합니다.
2. **보관 기간 작업**을 겁니다. Database → Extensions 에서 `pg_cron`을 켜고 `db/web.sql` 맨 아래 주석의 `cron.schedule`을 실행합니다. 이 작업이 없으면 다시 오지 않는 계정의 기록이 30일 뒤에도 남아 동의 창의 문장이 거짓이 됩니다.
3. **로그인 제공자 셋**을 켭니다. Authentication → Providers 에서 GitHub · Google · Kakao 를 각각 켜고, 제공자에서 만든 OAuth 앱의 ID 와 비밀을 넣습니다. 세 곳 모두 콜백 주소는 Supabase 가 그 화면에 보여 주는 `https://<프로젝트>.supabase.co/auth/v1/callback` 하나입니다. 이 사이트의 주소가 아닙니다.

   | 제공자 | 앱을 만드는 곳 | 넣을 값 | 살필 것 |
   | --- | --- | --- | --- |
   | GitHub | Settings → Developer settings → OAuth Apps → New OAuth App | Client ID · Client secret | Authorization callback URL 에 위 콜백 주소 |
   | Google | Google Cloud Console → API 및 서비스 → OAuth 동의 화면을 만든 뒤 사용자 인증 정보 → OAuth 클라이언트 ID(웹 애플리케이션) | 클라이언트 ID · 보안 비밀 | 승인된 리디렉션 URI 에 위 콜백 주소. 동의 화면이 "테스트" 상태면 등록한 테스트 사용자만 로그인됩니다 |
   | 카카오 | Kakao Developers → 내 애플리케이션 → 앱 추가 → 카카오 로그인 활성화 | REST API 키 · Client Secret(보안 탭에서 발급) | Redirect URI 에 위 콜백 주소. 동의 항목에서 닉네임 · 프로필 사진 · 카카오계정(이메일)을 켭니다 |

   카카오의 이메일 동의 항목은 앱 설정에 따라 켤 수 없을 수 있습니다(비즈 앱 전환이 필요하다고 알고 있으나 이 문서를 쓰며 확인하지 못했습니다). 이메일을 받지 못하면 Supabase 의 Kakao 설정에서 "Allow users without an email"을 켜야 로그인됩니다. 메뉴 이름은 각 콘솔에서 바뀔 수 있습니다.
4. **한 사람 한 계정**을 위해 Authentication → Sign In / Providers 의 "Allow manual linking"을 켭니다. 아래 "한 사람 한 계정"에 이유가 있습니다.
5. **돌아올 주소**를 넣습니다. Authentication → URL Configuration 의 Redirect URLs 에 `https://a11y-lens.<서브도메인>.workers.dev/api/auth/callback`을 더합니다.
6. **`wrangler.jsonc`의 `vars`**에 Project URL 과 publishable(또는 `anon`) 키, 켠 제공자를 적고 `main`에 반영합니다. 두 값은 공개해도 되는 값입니다. `service_role` · secret 키는 넣지 않습니다.

### 파일 · ZIP 검사의 저장

로그인한 사람이 검사 화면에서 "계정에 저장"을 켠 검사만 서버에 남습니다. 기본은 꺼짐이고, 처음 켤 때 무엇이 남는지 보여 주고 주소 검사와 별개의 동의(`files-2026-11-23`)를 받습니다. 켜지 않거나 동의하지 않으면 지금처럼 브라우저 안에서만 검사합니다.

원본은 Postgres 의 `bytea` 열에 둡니다. Supabase Storage 나 R2 를 쓰지 않은 이유는 용량 한도 · 본인만 읽기 · 기한 삭제 · 계정 삭제를 전부 `service_role` 키 없이 DB 함수와 RLS 로 지킬 수 있어서입니다. 저장소를 따로 두면 기한이 지난 파일을 지우는 데 서버 비밀이 필요합니다.

| 무엇 | 값 | 어디서 지키나 |
| --- | --- | --- |
| 원본 한 개 | 5MB. 넘으면 요약만 남김 | `web_begin_file` |
| 계정 합계 | 20MB. 넘으면 요약만 남김 | `web_begin_file` |
| 전체 합계 | 300MB(무료 DB 500MB 안). 넘으면 요약만 남김 | `web_begin_file` |
| 하루 저장 건수 | 50건 | `web_begin_file` |
| 보관 | 주소 검사와 같은 최근 30건 · 30일 | `web_begin_file` · `web-file-retention` |
| 올리는 단위 | 240,000바이트씩 순서대로, 선언한 크기까지만, 10분 안에 | `web_put_chunk` |
| 형식 | ZIP 은 머리의 `PK` 서명과 꼬리의 끝 기록, HTML 은 NUL 바이트와 실행 파일 · PDF 서명이 없을 것. 어긋나면 원본을 버리고 요약만 남김 | `web_seal_file` |

서버는 원본을 **풀지 않고 해석하지 않고 실행하지 않습니다.** 검사는 올리기 전에 브라우저가 마쳤고, 서버는 받은 바이트를 그대로 두었다가 본인에게 그대로 돌려줍니다. 그래서 ZIP 폭탄과 압축 안의 경로 조작은 서버에서 일어날 자리가 없습니다. 파일 이름은 폴더 경로와 제어 문자를 뗀 120자까지만 받고 DB 의 값으로만 씁니다 — 서버의 파일 경로로 쓰지 않습니다. 내려받은 원본은 페이지가 열지 않고 파일로만 내려 줍니다.

막지 못하는 것도 적습니다. 원본 안에 무엇이 들었는지(악성 코드, 개인정보)는 보지 않습니다. 본인만 내려받으므로 남에게 퍼지지는 않습니다. DB 는 Supabase 가 디스크 단위로 암호화하지만 이 저장소가 따로 암호화하지는 않습니다.

켜는 순서: SQL Editor 에서 `db/web-files.sql`을 한 번 실행하고, 맨 아래 주석의 `cron.schedule`(`web-file-retention`)을 실행합니다. 실행하기 전에는 서버가 상태를 읽지 못해 검사 화면과 내 계정이 저장 구역을 보이지 않습니다. 배포와 SQL 의 순서는 어느 쪽이 먼저여도 됩니다.

실제 Supabase 에서 확인하지 못한 것: 조각을 올리고 받는 함수가 PostgREST 를 거쳐 실제 크기(5MB)에서 시간 한도 안에 도는지. 가짜 서버와 빈 Postgres 에서만 확인했습니다.

### ZIP 검사는 회원만

로그인이 켜진 빌드에서 ZIP 파일 검사는 회원만 씁니다. 회원이 아닌 사람이 ZIP 을 넣거나 ZIP 없이 검사하기를 누르면 "회원가입 후 사용할 수 있습니다. 회원가입하시겠어요?" 창을 띄우고, 가입을 고르면 로그인으로 보냈다가 검사 화면으로 돌려보냅니다. HTML 붙여넣기 · 예제 화면 · 나머지 도구는 가입 없이 그대로입니다. 로그인이 꺼진 빌드에는 이 문이 없습니다.

누가 쓸 수 있는지는 서버가 `/api/me`의 `features.zip`으로 정하고(`worker/index.js`의 `me`), 화면(`site/try/member.js`)은 그 값만 봅니다. 지금은 로그인한 사람 모두입니다. 가입 승인제를 붙이려면 그 값을 DB 의 승인 여부로 바꿉니다.

한계: ZIP 은 브라우저 안에서 풀고 검사하므로 이것은 **화면의 문**입니다. 서버가 지키는 주소 검사 한도와 달리, 페이지의 스크립트를 고쳐 쓰는 사람은 막지 못합니다. 서버가 지키는 것은 저장(원본 · 요약)입니다.

### 한 사람 한 계정

한 사람이 제공자마다 계정을 따로 가지면 무료 한도가 제공자 수만큼 늘어납니다. 두 겹으로 묶습니다.

- **이메일이 같으면 자동으로 한 계정입니다.** Supabase 는 제공자가 확인해 준 이메일이 같은 로그인을 같은 사용자에 잇습니다. GitHub 과 Google 을 같은 이메일로 쓰는 사람은 어느 쪽으로 들어와도 같은 사용량과 기록을 씁니다.
- **이메일이 다르거나 없으면 직접 잇습니다.** `/account/`의 "연결된 로그인"에서 로그인한 채로 다른 제공자를 잇습니다(`/api/auth/link`). 이메일을 주지 않는 카카오 로그인이 이 길을 씁니다. Supabase 의 "Allow manual linking"이 꺼져 있으면 실패합니다.
- 이미 다른 계정에 이어진 제공자는 이을 수 없습니다. 그 계정을 지운 뒤 잇습니다. 두 계정의 기록을 합치는 기능은 없습니다.

**막지 못하는 것:** 이메일이 서로 다른 계정을 일부러 따로 만들어 쓰는 사람은 구별할 수 없습니다. 본인 확인(휴대폰 인증 등)을 붙이지 않는 한 어느 서비스도 같습니다. 유료 플랜을 붙일 때 한도를 계정이 아니라 결제 주체에 묶으면 이 틈의 값이 줄어듭니다.

**한 계정은 한 곳에서만 씁니다.** 한 계정을 여러 사람이 돌려 쓰면 한도가 사람 수만큼 늘어납니다. 새로 로그인하면 앞선 로그인이 끝납니다.

- 로그인 직후 Worker 가 `web_claim_session`을 불러 방금 한 로그인을 계정의 "지금 로그인"(`web_sessions`)으로 삼습니다. 더 늦게 만든 세션만 자리를 가져가므로 밀려난 쪽이 함수를 직접 불러 되찾지 못합니다.
- 밀려난 로그인은 접근 토큰이 만료되기 전에도 `web_` 함수와 기록 읽기에서 거절됩니다(`web_session_ok`). 판단은 DB 가 하고 Worker 는 쿠키를 지워 로그인을 다시 묻게만 합니다.
- 같은 때 Supabase 에 `logout?scope=others`를 보내 앞선 로그인의 갱신 토큰도 끊습니다.
- Supabase 의 "사용자당 세션 하나" 설정은 유료 기능이라 쓰지 않았습니다.

**막지 못하는 것:** 한 사람이 번갈아 로그인하며 쓰는 것과, 한 브라우저를 여러 사람이 같이 쓰는 것은 구별하지 못합니다. 서로의 로그인을 끊게 되어 불편해질 뿐입니다.

### 켠 뒤 확인

1. `/account/`에서 로그인하고 이메일과 "0 / 5"가 보이는지
2. `/try/`에서 주소를 넣어 동의 창이 뜨고, 동의 뒤 결과와 메뉴의 사용량을 열어 "1 / 5"가 보이는지
3. `/account/`의 기록에 호스트와 경로, 수치가 보이고 지워지는지
4. Supabase 의 Table Editor 에서 `web_url_scans`에 물음표 뒤와 선택자가 없는지
5. 다른 계정으로 로그인해 앞 계정의 기록이 보이지 않는지
6. 같은 이메일의 다른 제공자로 로그인해 같은 사용량이 보이는지, `/account/`에서 카카오를 이은 뒤 카카오로 로그인해도 같은 계정인지

### DB 함수 확인

`db/test/web.test.sql`이 한도의 경계(5번째 통과 · 6번째 거절), 추가 검사권, 스스로 사용량을 고치지 못함, 계정 사이의 격리, 한 계정 한 로그인(나중 로그인이 자리를 가져가고 앞선 로그인은 읽기도 막힘), 보관 개수, 계정 삭제, 그리고 파일 저장(한도 바로 아래 · 바로 위, 조각 순서와 넘침, 형식 확인, 용량, 계정 사이의 격리, 삭제)을 봅니다. Supabase 가 아닌 빈 Postgres 16 에서 돕니다.

```bash
createdb webtest && cd db/test && psql -d webtest -q -f web.test.sql   # 끝에 "web.sql 확인 통과"
```

CI 에는 넣지 않았습니다. `db/web.sql` · `db/web-files.sql`을 고치면 손으로 돌립니다.

### 손으로 띄워 보기

```bash
pnpm site:build && node scripts/serve-site.mjs   # 페이지와 Worker 를 한 포트에. 로그인은 꺼진 채
```

### 유료 플랜을 붙일 자리

결제는 없습니다. 붙일 때 바뀌는 곳은 DB 뿐입니다.

- `web_plans`에 요금제 줄을 더합니다. 한도는 `web_begin_scan`이 이 표에서 읽습니다.
- `web_entitlements`의 `plan`(구독)과 `bonus_scans`(추가 검사권)를 결제 확인을 받은 서버가 씁니다. 로그인한 사람은 이 표를 읽기만 합니다.
- 결제 확인을 받는 서버는 RLS 를 넘어 써야 하므로 서버 비밀이 필요합니다. 그 비밀은 `wrangler secret`으로만 두고 `vars` · 코드 · 문서에 적지 않습니다.
- 무료 한도의 숫자는 `db/web.sql`의 seed, `worker/lib/plans.js`, `site/pricing/index.html` 세 곳에 있고 `scripts/test/worker.test.mjs`가 서로 같은지 봅니다.

## 첫클릭 응답을 계정에 모을 때

- 브라우저에 남기는 기록은 `site/lib/store.js`의 `read`·`write`·`clear`만 거칩니다. 이 모듈을 계정 저장소로 갈아 끼우고, 표를 만들 때 RLS와 정책을 같은 커밋에 넣습니다.
- 서버를 부르는 페이지가 되므로 그 페이지에 `<meta name="a11y-lens-api" content="on" />`을 더합니다. 빌드가 그 페이지의 CSP 만 `connect-src 'self'`로 엽니다.
- `latest`(직전 검사)를 계정의 이력 조회로 바꾸면 1차·2차 대조가 창을 닫아도 이어집니다. 그러려면 선택자를 서버에 남겨야 하므로 동의문과 `CONSENT_VERSION`을 함께 고칩니다.


## 웹 작업실 디자인과 로컬 작업 기록

화면별 구성과 검증 범위는 [웹 디자인과 검사 흐름](WEB_DESIGN.md)에 있습니다. 상단 메뉴·모바일 메뉴·공통 푸터는 모든 웹 화면에 적용합니다. `site/shell.js`가 메뉴와 움직임 설정을 맡고, 색·간격·기본 조작 요소는 `site/site.css`에서 관리합니다.

- `/history/`는 서버 이력이 아니라 이 브라우저의 최근 검사 요약 12개입니다.
- 마지막 상세 결과와 대조 근거는 같은 탭의 `sessionStorage`에만 남깁니다. 원본 HTML·CSS·ZIP과 캡처는 넣지 않습니다.
- 원본을 다시 선택하면 기존 엔진의 같은 선택자 비교를 그대로 씁니다.
- 최근 작업과 안내에서 이 기록을 지울 수 있습니다. 계정 기록 삭제와는 별개입니다.
- 캐릭터는 WebP, 웹폰트는 같은 출처의 WOFF 파일입니다. 외부 폰트 요청은 없으며 CSP는 글꼴에만 `font-src 'self'`를 추가합니다.
- 로그인 켬·끔 빌드를 모두 확인해야 합니다. 계정 저장·주소 검사·동의·사용량 API와 DB는 이 디자인 변경에서 수정하지 않습니다.
