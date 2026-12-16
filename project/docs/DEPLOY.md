# 웹 서비스 배포·운영

Cloudflare Worker 하나가 정적 웹 화면과 API를 함께 제공합니다. 운영 주소는 해당 Worker의 **Domains & Routes** 또는 최신 배포 로그에서 확인합니다.

- **웹 화면** — `frontend-vanilla-js/`와 빌드한 공통 엔진(`project/engine-typescript/core`)을 저장소 루트의 `dist/site/`에 모읍니다.
- **API 요청** — `/api/*` 경로는 `backend-cloudflare-workers/index.js`가 먼저 처리합니다.

## 배포 구성

GitHub는 코드만 보관하고, `main`에 변경이 반영되면 Cloudflare Workers Builds가 빌드와 배포를 실행합니다. GitHub Pages는 쓰지 않습니다.

![배포 구성: GitHub 저장소의 main 반영, Cloudflare Workers Builds, Worker, Custom Domain, Supabase, Browser Rendering, Google Analytics 4, 검색 엔진의 연결](assets/deploy-architecture.svg)

| 구간 | 쓰는 것 | 조건 |
| --- | --- | --- |
| 코드 보관 | GitHub 저장소. 작업 브랜치 → `dev`(rebase) → `main`(merge commit) | Pages 미사용. Actions 워크플로는 수동 실행 전용 |
| 빌드·배포 | Cloudflare Workers Builds. `main`에 반영될 때만 `pnpm site:build`, `wrangler deploy` 실행 | 브랜치 미리보기 빌드는 끔 |
| 서비스 | Cloudflare Worker `a11y-lens`. 정적 화면(`dist/site`)과 `/api/*` | 정적 자산 요청은 Worker 호출 수에 들어가지 않음 |
| 주소 | Custom Domain `a11y-lens.minsangkwak.com`. `*.workers.dev`로 온 읽기 요청은 301로 옮김 | 주소는 `wrangler.jsonc`의 `SITE_ORIGIN` 한 곳에서 관리 |
| 계정·기록 | Supabase. GitHub·카카오 로그인, Postgres와 RLS 정책 | 공개 키와 이용자 세션으로만 접근 |
| 동적 화면 렌더링 | Worker의 `BROWSER` 바인딩(Browser Rendering). 주소 검사에서만 사용 | 계정당 하루 5회 |
| 방문 분석 | Google Analytics 4. 동의한 브라우저만 직접 전송 | 계정·운영 화면에는 넣지 않음 |
| 검색 | `sitemap.xml`, `robots.txt`, 네이버 소유 확인 meta | 계정·운영 화면은 noindex |

그림 원본은 `project/docs/assets/deploy-architecture.svg`입니다. 밝은 화면과 어두운 화면 모두에서 읽히도록 색을 두 벌 넣었습니다. 구성이 바뀌면 그림과 이 표를 함께 고칩니다.

## 로컬 실행과 배포

| 작업 | 명령·설정 |
| --- | --- |
| 로컬 웹 화면 확인 | Node 22의 `project/`에서 `corepack enable`, `pnpm install --frozen-lockfile`, `pnpm dev`를 차례로 실행하고 출력된 주소를 엽니다. |
| 배포 파일 검토 | `project/`에서 `pnpm site:build` 후 `npx --yes wrangler@4.156.0 deploy --dry-run --config ../backend-cloudflare-workers/wrangler.jsonc` |
| 운영 배포 | Cloudflare Workers Builds에서 저장소의 `main`을 연결하고 루트 디렉터리를 `project`, 빌드 명령을 `pnpm site:build`, 배포 명령을 `npx --yes wrangler@4.156.0 deploy --config ../backend-cloudflare-workers/wrangler.jsonc`로 설정합니다. |
| 예비 배포 | GitHub Actions에서 `deploy-site.yml`을 `main`으로 직접 실행합니다. 로컬에서 배포하려면 Wrangler에 로그인한 뒤 `pnpm site:deploy`를 실행합니다. |

`pnpm site:build`는 엔진의 타입 표기만 지워 JS 를 만듭니다(`project/tools/build-core.mjs`). 타입 검사는 배포 빌드가 아니라 `pnpm verify`에서 합니다. 빌드는 화면마다 필요한 모듈을 `modulepreload`로 알리고, `/assets/`의 글꼴과 그림은 일주일 동안 캐시합니다. 글꼴 파일을 바꿀 때는 파일 이름도 함께 바꿉니다.

Workers Builds의 루트는 `project`, Worker 이름은 `backend-cloudflare-workers/wrangler.jsonc`의 `name`입니다. Node 버전은 `project/.node-version`이 정합니다. 디렉터리를 옮기면 Workers Builds의 루트·배포 명령, `wrangler.jsonc`의 `main`·`assets.directory`, `project/package.json`의 스크립트 경로를 함께 고칩니다. 브랜치 미리보기 빌드는 끄고 기능 브랜치와 통합 브랜치에서 [검증 절차](CI.md)를 수행합니다. GitHub의 검사·배포 워크플로는 수동 실행으로 설정합니다. 예비 배포에는 저장소 Actions 시크릿 `CLOUDFLARE_ACCOUNT_ID`와 대상 계정으로 제한한 `CLOUDFLARE_API_TOKEN`이 필요합니다.

## 주소 검사와 로그인

`wrangler.jsonc`의 `SUPABASE_URL`과 `SUPABASE_PUBLISHABLE_KEY`가 모두 설정되면 빌드가 계정 화면과 주소 검사를 포함합니다. 두 값이 비어 있으면 예제와 로컬 검사·보조 도구만 표시합니다. 개발용 `SITE_LOGIN`은 화면의 빌드 조건을 선택하므로 실제 세션과 API를 검증할 때는 Worker도 같은 설정으로 실행합니다.

1. 새 Supabase 프로젝트에 `backend-cloudflare-workers/supabase/web.sql`을 먼저 적용하고 원본 파일 저장 기능을 쓸 경우 `backend-cloudflare-workers/supabase/web-files.sql`을, 방문 집계와 운영 현황을 쓸 경우 `backend-cloudflare-workers/supabase/web-admin.sql`을, 방문자 수와 접속 환경까지 볼 경우 그 뒤에 `backend-cloudflare-workers/supabase/web-visitors.sql`을 이어서 적용합니다. 두 파일은 새 테이블과 함수를 만드는 초기 설정입니다. 기존 운영 DB에는 이미 적용한 SQL을 다시 실행하지 않습니다. 공유 링크·API 키·재검사 목록을 쓸 경우 `backend-cloudflare-workers/supabase/web-extras.sql`을 마지막에 적용합니다. 이 파일을 적용하기 전에는 내 계정의 해당 구역과 검사 화면의 공유 버튼이 동작하지 않고, 나머지 기능은 그대로 동작합니다.
2. Supabase에서 `pg_cron`을 활성화합니다. 각 SQL 마지막에 있는 `web-retention`, `web-file-retention`, `web-visit-retention`, `web-facet-retention` 작업을 해당 기능에 맞게 등록하고 실행 이력을 확인합니다. 활성 계정과 비활성 계정 모두에 보관 기한을 적용하는 작업입니다. `backend-cloudflare-workers/supabase/web-extras.sql`을 적용했다면 그 파일 끝의 한 줄(기간이 지난 공유 링크 삭제)을 `web-retention` 작업에 더합니다.
3. 사용할 인증 제공자를 설정합니다. 제공자의 OAuth 앱에는 Supabase가 안내하는 `https://<프로젝트>.supabase.co/auth/v1/callback`을 등록합니다. Supabase의 허용된 Redirect URLs에는 **이 서비스의 운영 도메인**에 `/api/auth/callback`을 붙인 주소를 등록합니다.
4. `AUTH_PROVIDERS`에 실제로 설정한 제공자 이름을 넣습니다. 지원 값은 `github`, `google`, `kakao`입니다. 다른 제공자를 같은 계정에 연결할 때는 Supabase의 수동 연결 설정을 켭니다. 이메일을 반환하지 않는 제공자를 사용하는 경우 해당 인증 제공자의 이메일 설정도 확인합니다.
5. Worker에는 프로젝트 URL과 publishable 또는 anon 키를 설정합니다. OAuth 제공자의 비밀은 Supabase에서 관리합니다. Worker API는 로그인한 사용자의 토큰으로 DB 함수를 호출합니다.

## 사이트 주소

운영 주소는 `wrangler.jsonc`의 `SITE_ORIGIN` 한 곳에 적습니다. 빌드는 이 값으로 화면의 canonical과 링크 미리보기 표시, `sitemap.xml`, `robots.txt`, 배포하는 `openapi.json`의 서버 주소를 만듭니다. Worker는 `workers.dev` 주소로 온 읽기 요청을 이 주소의 같은 경로로 301 이동시킵니다. 값이 비어 있으면 이 표시들과 이동을 모두 뺍니다.

처음 보이는 언어는 `wrangler.jsonc`의 `SITE_LANG`(`en` · `ko`)에 적습니다. 주소는 언어와 상관없이 하나입니다. Worker는 언어 전환 링크(`?lang=ko`)를 받으면 고른 언어를 쿠키(`a11y-lens-lang`, 1년)에 적고, 화면 요청에는 그 언어의 벌을 같은 주소로 내보냅니다. 언어 이름을 단 옛 주소(`/ko/try/` · `/en/try/`)는 같은 화면의 주소로 301 이동시킵니다. 검색 엔진에는 처음 보이는 언어의 화면만 실립니다.

도메인을 바꿀 때는 순서를 지킵니다.

1. Cloudflare에서 Worker에 Custom Domain을 붙이고 새 주소가 열리는지 확인합니다.
2. Supabase의 Authentication > URL Configuration에서 Site URL을 새 주소로 바꾸고, Redirect URLs에 `새 주소/api/auth/callback`을 추가합니다. 이 단계 전에 3번을 배포하면 로그인이 실패합니다.
3. `SITE_ORIGIN`을 고쳐 배포합니다.
4. 새 주소에서 로그인, `/sitemap.xml`, `/robots.txt`를 확인하고 예전 주소가 새 주소로 옮겨지는지 봅니다.

링크 미리보기 그림은 `frontend-vanilla-js/assets/share.png`(1200×630)입니다. 본인 기록(`/account/`, `/history/`)과 운영 현황(`/admin/`)은 검색에 싣지 않습니다.

## 데이터가 저장되는 위치

| 종류 | 처리·보관 |
| --- | --- |
| HTML·ZIP 기본 검사 | 부모 페이지가 검사 엔진을 별도 출처의 샌드박스 프레임에 전달합니다. 프레임은 검사 대상의 스크립트와 인라인 이벤트를 실행하지 않고 외부 이미지·글꼴을 불러오지 않습니다. ZIP은 같은 묶음의 스타일시트를 사용하며 최대 20개 HTML을 검사합니다. |
| 최근 작업 | 이 브라우저에 최근 검사 요약 12개를 둡니다. 마지막 상세 결과와 비교 근거는 같은 탭의 `sessionStorage`에 둡니다. 최근 작업 또는 사용 안내에서 로컬 기록을 지울 수 있습니다. |
| 주소 검사 | 로그인과 동의 후 Worker가 문서와 스타일시트를 가져옵니다. 동적 화면은 `BROWSER` 바인딩의 `quickAction("content")`로 입력한 경로와 해시를 렌더링합니다. 별도 API 토큰은 사용하지 않습니다. DB에는 호스트·경로·시각과 집계 수치를 남깁니다. 쿼리 문자열, 원본 문서, 화면 캡처와 선택자는 주소 검사 기록에서 제외합니다. |
| 파일·ZIP 원본 저장 | 로그인 후 별도의 동의를 받고 저장을 선택했을 때만 동작합니다. DB의 `bytea` 열에 원본을 담고 소유자의 인증을 거쳐 파일로 내려줍니다. 서버는 압축을 풀거나 내용을 실행하지 않습니다. |
| 공유 링크·점수 배지 | 로그인한 이용자가 검사 결과에서 직접 만들고 별도의 동의(`share-…` 판)를 받습니다. Worker가 `frontend-vanilla-js/lib/share-shape.js`로 다시 추린 결과(화면 이름, 점수·건수, 선택자·규칙·측정값·색)만 `web_shares`에 둡니다. 글귀·마크업·속성값·쿼리 문자열은 넣지 않습니다. 링크의 값은 SHA-256 지문으로만 남고 1·7·30일 뒤 열리지 않습니다. 배지는 줄 번호로 찾아 점수만 그립니다. |
| API 키 | 키는 Worker가 만들어 한 번만 보여 주고 DB에는 지문과 앞 9글자만 둡니다. `/api/v1/…`은 쿠키를 보지 않고 `Authorization: Bearer` 키로만 확인하며 읽기 전용입니다. |
| 재검사 목록 | 호스트·경로와 마지막 두 번의 점수만 둡니다. 서버가 예약 실행하거나 메일을 보내지 않습니다. 일주일이 지나면 화면이 알리고 이용자가 직접 다시 검사합니다. |
| 보고서·개선 보드·지난 검사 비교 | 서버를 쓰지 않습니다. 제출용 보고서(`/report/`)는 같은 탭의 결과를 브라우저 인쇄로 PDF로 만듭니다. 개선 보드(`/board/`)와 주소별 지난 검사의 지문·점수는 이 브라우저의 `localStorage`에만 둡니다. |
| 변경 기록 | `/changelog/`는 빌드가 `frontend-vanilla-js/changelog/changes.json`에서 만듭니다. 판정·점수·수집 범위가 달라지면 `project/engine-typescript/core/package.json`의 버전을 올리고 맨 위에 기록을 더합니다. 버전은 날짜당 한 번만 올립니다. 같은 날 다시 바꾸면 버전은 그대로 두고 그날 기록의 항목에 이어 적습니다. API 문서 판(`frontend-vanilla-js/developers/openapi.json`의 `info.version`)도 날짜 하나로 적고 같은 날에는 올리지 않습니다. 두 버전이 다르거나 같은 날짜·같은 버전의 기록이 둘이면 빌드가 멈춥니다. |
| 계정 정리 | `/account/`에서 기록별 삭제, 저장한 원본 내려받기·삭제, 계정 삭제가 가능합니다. 계정별 기록에는 사용자의 ID와 현재 세션을 확인하는 DB 정책을 적용합니다. |
| 방문 집계 | Worker가 화면 요청을 날짜·화면 경로·유입 표시(`direct`, `internal`, `ref:호스트`, 주소의 `from` 값)별 횟수로만 셉니다. 이 집계는 화면의 스크립트 없이 서버에서 하며 IP·계정은 쓰지 않습니다. 검색 로봇과 링크 미리보기는 제외합니다. 검사 기록이 생길 때마다 날짜별 건수도 따로 올려, 기록이 30일 뒤 지워져도 추이가 남습니다. 두 집계는 400일 뒤 삭제합니다. `wrangler.jsonc`의 `run_worker_first`와 `backend-cloudflare-workers/lib/visits.js`의 `PAGES`는 같은 목록을 유지합니다. |
| 검색 · AI 로봇 안내 | 대표 주소가 있으면 빌드가 `sitemap.xml`, `robots.txt`, `llms.txt`를 만듭니다. `robots.txt`는 `/api/`와 본인 전용 화면만 막고, AI 검색·답변·학습 로봇(`project/tools/build-site.mjs`의 `AI_ROBOTS`)의 이름을 적어 공개 화면 전체를 허용합니다. `llms.txt`는 사이트 소개와 검색에 싣는 화면의 제목·설명을 처음 보이는 언어로 적습니다. Cloudflare의 AI 로봇 차단과 robots.txt 관리 기능은 꺼 둡니다. |
| 방문자 집계 | `wrangler.jsonc`의 `VISITOR_COUNT_FROM`(한국 날짜)부터 켜집니다. 그 전에는 위의 방문 집계만 하고 쿠키를 두지 않습니다. 이 날짜는 처리방침에 적은 시행일과 같아야 하고 테스트가 대조합니다. Worker는 브라우저 쿠키 `a11y-lens-seen`(`HttpOnly`, 400일)에 마지막으로 온 한국 날짜만 적고, 그날·그 주·그 달의 첫 방문일 때만 방문자 수를 올립니다. 방문자에게 번호를 붙이지 않습니다. 접속 나라(Cloudflare의 `cf.country`), 기기 갈래, 브라우저·운영체제 이름, 언어는 방문자 한 사람에 하루 한 번, 화면을 연 시각은 조회마다 `web_visit_facets`에 날짜별 합계로 더합니다. 이름을 아는 로봇(검색 엔진·AI·링크 미리보기)은 조회로 세지 않고 이름별로 셉니다. 추적 거부 신호(GPC)를 보내는 브라우저에는 쿠키를 두지 않고 유입 횟수만 셉니다. 운영 현황을 연 브라우저에는 쿠키에 운영자 표시를 적어 그 조회를 방문에서 뺍니다. `web-visitors.sql`을 적용하지 않은 DB에서는 예전 함수로 조회만 세고 운영 현황의 방문자 구역은 비어 있습니다. 합계는 400일 뒤 삭제합니다(`web-facet-retention`). |
| 방문 분석(GA4) | `wrangler.jsonc`의 `GA_MEASUREMENT_ID`가 있고 로그인을 켠 빌드에서만 들어갑니다. 빌드가 대상 화면에 측정 ID와 `/lib/analytics.js`를 넣고 그 화면의 CSP에 Google Analytics 주소를 더합니다. 동의 창에서 동의한 브라우저에서만 `gtag.js`를 불러오고, 주소의 `?`·`#` 뒤는 떼고 보냅니다. `/account/`, `/history/`, `/admin/`, `/shared/`에는 넣지 않습니다. 수집 범위를 바꾸면 처리방침의 "방문 분석"을 함께 고칩니다. |
| 검색 도구 소유 확인 | `NAVER_SITE_VERIFICATION`은 첫 화면의 `naver-site-verification` meta로, `DAUM_WEBMASTER_PIN`은 `robots.txt`의 `#DaumWebMasterTool:` 줄로 나갑니다. 비우면 싣지 않습니다. |
| 운영 현황 | `/admin/`은 `web_admins`에 등록한 계정에만 최근 13주의 주별 추이(유입, 조회, 가입, 유입 대비 가입 비율, 검사)와 유입 경로를 보여 줍니다. 그 밖의 요청에는 API가 없는 길과 같은 404로 답합니다. 운영자는 SQL 편집기에서 `insert into public.web_admins (owner) select id from auth.users where email = '...'`로 지정합니다. 메뉴에는 링크를 두지 않습니다. |
| 만든 사람·문의 | 빌드가 `frontend-vanilla-js/author.json`의 GitHub 주소를 `/about/`과 푸터에, 이메일을 처리방침의 문의 이메일과 푸터의 문의하기 링크에 넣습니다. 이름·소개·포트폴리오는 화면과 구조화 데이터에 싣지 않습니다. 비운 값은 해당 문장을 싣지 않습니다. |
| API 문서·만든 방식 | `/developers/`는 로그인을 켠 빌드에만 들어가며 빌드가 `frontend-vanilla-js/developers/openapi.json`에서 화면을 만듭니다. API의 길, 요청·응답, 오류 값을 바꾸면 이 파일을 함께 고칩니다. `/about/`은 두 빌드 모두에 들어가고 서버·DB 설명은 켠 빌드에만 표시합니다. |
| 처리방침·약관 | 로그인을 켠 빌드에만 `/privacy/`와 `/terms/`가 들어갑니다. 수집 항목, 보관 기간, 위탁 업체, 로그인 제공자가 달라지면 동의문과 함께 `frontend-vanilla-js/privacy/index.html`의 내용과 시행일을 고칩니다. 문의 이메일은 운영자가 정한 주소로 채웁니다. |

로컬에서 공식 렌더링 바인딩을 확인할 때에는 Quick Actions를 지원하는 Wrangler 버전(4.167.0에서 확인)을 사용합니다. 운영 Worker에는 `wrangler.jsonc`의 `BROWSER` 바인딩이 필요합니다. [Cloudflare Quick Actions](https://developers.cloudflare.com/browser-run/quick-actions/)

### 사용 한도와 보관

- 주소 검사는 한국 시간 기준 하루 5회입니다. 주소 검사와 저장한 파일 검사는 종류별 최근 30건, 30일을 기준으로 정리합니다. 기록을 지워도 당일 주소 검사 사용량은 유지됩니다.
- 파일 저장은 계정당 하루 50건, 원본 하나 5MB·계정 합계 20MB·서비스 전체 300MB입니다. 원본 저장 용량을 넘으면 요약만 남깁니다. 서버는 240,000바이트 단위로 순서와 선언된 크기를 확인하며 받습니다.
- 업로드한 ZIP과 HTML은 형식·용량을 확인합니다. 원본의 악성 코드나 개인정보를 식별하는 콘텐츠 검사 기능은 제공하지 않습니다. 보관 기간이 지난 기록과 미완성 업로드는 정리 작업의 대상입니다.
- 로그인 기능이 켜진 배포에서는 회원에게 ZIP 검사 화면을 제공합니다. ZIP 검사 자체는 로컬에서 실행하므로 계정의 서버 저장 권한과 주소 사용량은 별도로 DB 함수에서 확인합니다.
- 사이트맵 검사는 한 번에 5페이지까지 차례로 검사하고 페이지마다 주소 검사 1회를 씁니다. 사이트맵을 읽는 요청은 사용량을 쓰지 않지만 로그인·동의·남은 횟수를 확인합니다. 하루 한도(5회)가 그대로 상한이므로 Browser Run 사용 시간은 늘지 않습니다.
- 공유 링크는 계정당 동시에 5개(건당 60KB 이하), API 키는 계정당 2개·키당 하루 100번, 재검사 목록은 계정당 3개입니다. 값은 `backend-cloudflare-workers/lib/plans.js`와 `backend-cloudflare-workers/supabase/web-extras.sql`에 함께 있습니다.
- 요금제 표·검사권·사용량 함수는 `backend-cloudflare-workers/supabase/web.sql`, 파일 저장 한도는 `backend-cloudflare-workers/supabase/web-files.sql`, 화면에 쓰는 기준값은 `backend-cloudflare-workers/lib/plans.js`에 있습니다. 한도를 바꾸면 관련 DB, 화면과 테스트를 같이 갱신합니다.

### 요청과 세션

- 로그인은 PKCE를 사용하며 토큰을 `HttpOnly`, `Secure`, `SameSite=Lax` 쿠키에 담습니다. Worker는 상태 변경 요청의 출처를 확인합니다. DB의 `web_claim_session`과 `web_session_ok`는 같은 계정에서 새로 로그인한 세션을 기준으로 읽기·쓰기 권한을 판정합니다.
- 주소 검사 전 공개 도메인·프로토콜·포트와 DNS 응답을 검토하고 리다이렉트마다 다시 확인합니다. 리다이렉트는 최대 3번, HTML은 2MiB, CSS는 장당 512KiB와 검사당 12장으로 제한합니다.
- 정적 문서를 읽거나 동적 화면을 성공적으로 받아 온 뒤 `web_begin_scan`이 사용량과 기록을 한 트랜잭션으로 처리합니다. 로그인한 계정의 최근 검사에 속하는 스타일시트만 내려받고, 브라우저가 최종 수치를 `web_finish_scan`에 보냅니다.
- 화면의 CSP와 검사 프레임의 샌드박스 설정은 빌드 결과에서 확인합니다. API가 필요한 화면만 같은 출처와 연결하도록 구성합니다. 받아 온 대상 문서는 부모 페이지에서 실행하지 않습니다.

- 모든 정적 응답에는 `frontend-vanilla-js/_headers`의 보안 헤더(HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `frame-ancestors`)를 붙입니다. 화면별 CSP는 각 HTML의 `meta`에 있습니다.

### 한계

Worker가 DNS를 확인한 시점과 실제 요청 시점 사이에 주소가 바뀔 가능성이 남습니다. 자동 렌더링은 공개 페이지를 새 브라우저로 열며 같은 출처의 리소스만 허용합니다. 외부 API·CDN에 의존하거나 인증·사용자 조작이 필요한 경우 화면이 일부만 보일 수 있습니다. 공급자 한도, 시간 초과, 빈 문서는 검사 실패로 안내합니다. 스타일을 가져오지 못한 경우 결과 안내를 확인합니다.

인증과 DB의 자동 검증은 모의 Supabase와 테스트용 PostgreSQL을 사용합니다. 실제 공급자의 로그인·계정 연결, 최대 크기 파일의 저장과 내려받기는 배포 환경에서 확인합니다.

## 켠 뒤 확인

1. 운영 주소의 홈과 검사 시작 화면을 PC와 모바일에서 엽니다. 공개 예제를 검사하고 결과에서 수정 요청서 복사와 수정본 대조까지 진행합니다.
2. 로그인 가능한 제공자마다 운영 콜백에서 원래 화면으로 돌아오는지 확인합니다. 로그아웃 상태에서는 주소 검사·서버 보관을 사용할 수 없어야 합니다.
3. 테스트할 수 있는 공개 주소를 동의 후 검사합니다. 사용량 증가와 계정 기록의 호스트·경로를 확인하고, 쿼리 문자열과 원본이 저장되지 않았는지 확인합니다.
4. 원본 저장을 껐을 때와 직접 켰을 때를 각각 확인합니다. 소유자 계정에서 내려받기·삭제하고 다른 계정에서는 열리지 않는지 확인합니다.
5. `backend-cloudflare-workers/supabase/web-extras.sql`을 적용했다면 검사 결과에서 공유 링크를 만들어 로그아웃한 창에서 열리는지, 내 계정에서 지운 뒤 열리지 않는지 확인합니다. API 키를 만들어 `curl`로 `/api/v1/usage`를 부르고, 끈 뒤 `401`이 오는지 확인합니다. 주소 검사 기록에서 재검사 목록에 넣고 다시 검사했을 때 지난 점수와 견주는 안내가 나오는지 확인합니다.
6. 보관 정리 작업의 최근 실행 상태, 로컬 기록과 계정 기록의 개별 삭제, 같은 계정의 이전 세션 처리를 확인합니다. 계정 삭제 검증에는 별도의 시험 계정을 사용합니다.

## DB 함수 확인

빈 테스트 전용 PostgreSQL에서 실행합니다. 테스트가 임시 인증 스키마와 역할을 만들고 `backend-cloudflare-workers/supabase/web.sql`, `backend-cloudflare-workers/supabase/web-files.sql`, `backend-cloudflare-workers/supabase/web-admin.sql`을 실제로 적용합니다.

```sh
createdb webtest
psql -d webtest -q -f backend-cloudflare-workers/supabase/test/web.test.sql
createdb webextras
psql -d webextras -q -f backend-cloudflare-workers/supabase/test/web-extras.test.sql
```

두 테스트는 각각 새 DB에서 실행합니다. `web-extras.test.sql`은 `backend-cloudflare-workers/supabase/web-extras.sql`까지 적용해 공유 링크·API 키·재검사 목록의 한도 바로 아래·위, 만료, 지문 칸의 읽기 차단, 계정 간 격리와 계정 삭제를 점검합니다.

한도 바로 아래·위, 기록 소유권, 세션 교체, 파일 조각의 순서·용량·형식, 계정·기록 삭제, 방문 집계가 받는 값과 하루 줄 수, 운영 수치의 열람 권한을 점검합니다. 운영 DB에는 이 테스트를 실행하지 않습니다.
