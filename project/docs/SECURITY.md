# 보안 제보와 공개 범위

## 취약점 제보

취약점은 비공개로 제보해 주세요. 공개 이슈에 올리면 수정 전에 세부 정보가 노출될 수 있습니다.

1. 저장소의 **Security → Report a vulnerability**를 엽니다.
2. 해당 기능을 사용할 수 없으면 [개인정보 처리방침](https://a11y-lens.minsangkwak.com/privacy/)의 문의 이메일을 이용합니다.
3. 제보에 재현 주소, 요청·응답, 영향 범위를 포함합니다.

운영 서비스(`a11y-lens.minsangkwak.com`)를 시험할 때는 본인 계정만 사용하고, 다른 이용자의 기록 열람·삭제나 대량 요청은 하지 않습니다.

## 저장소에 있어도 되는 값

아래 값은 브라우저에 그대로 전달되는 공개 값입니다. 계정 간 격리는 값을 숨겨서가 아니라 DB의 RLS 정책과 함수가 맡습니다.

| 값 | 위치 | 공개해도 되는 이유 |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | `backend-cloudflare-workers/wrangler.jsonc` | 로그인 전 권한(anon)만 가진 공개 키입니다. 표마다 RLS를 켜고 쓰기는 DB 함수만 합니다. |
| `GA_MEASUREMENT_ID`, `NAVER_SITE_VERIFICATION` | `backend-cloudflare-workers/wrangler.jsonc` | 배포한 화면의 HTML에 그대로 실리는 값입니다. |
| 문의 이메일, GitHub 주소 | `frontend-vanilla-js/author.json` | 처리방침과 푸터에 표시하는 값입니다. |

## 저장소에 두지 않는 값

- Supabase `service_role`·`sb_secret_` 키, DB 접속 주소(`DATABASE_URL`), OAuth 제공자의 client secret
- Cloudflare API 토큰과 계정 ID. 예비 배포 워크플로는 저장소 Actions 시크릿에서만 읽습니다.
- 운영자 계정을 지정하는 SQL, 고객 파일, 검사 보고서, `.env` 파일. 저장소는 환경 변수 파일을 쓰지 않고 예시 파일도 두지 않습니다. DB 스키마를 적용할 때는 `psql "$DATABASE_URL" -f backend-cloudflare-workers/supabase/web.sql`처럼 접속 주소를 셸에서만 넘깁니다.

Worker는 `service_role` 키가 설정에 들어오면 로그인을 켜지 않습니다(`backend-cloudflare-workers/lib/supabase.js`). OAuth 제공자의 비밀은 Supabase 대시보드에만 둡니다.

## 서버가 지키는 것

- 로그인 토큰은 `__Host-` 접두사의 `HttpOnly`·`Secure`·`SameSite=Lax` 쿠키에만 두고, 상태를 바꾸는 요청은 출처를 확인합니다.
- 주소 검사는 공개 주소만 엽니다. 도메인·포트·DNS 응답을 확인하고 리다이렉트마다 다시 확인합니다.
- 검사 대상 문서는 출처가 없는 샌드박스 프레임에서 해석하고 스크립트를 실행하지 않습니다.
- 운영 현황(`/api/admin/stats`)은 DB의 운영자 표에 등록한 계정에만 답하고, 그 밖에는 없는 길과 같은 404로 답합니다.

한계와 운영 확인 절차는 [배포 문서](DEPLOY.md)에 있습니다.
