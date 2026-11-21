# 소개 페이지 배포

`site/`의 소개 페이지를 Cloudflare Workers 정적 자산으로 배포합니다. 저장소는 비공개로 두고, 페이지만 공개 주소(`https://a11y-lens.<계정 서브도메인>.workers.dev`)로 열립니다. 데스크톱 앱과 CLI는 배포 대상이 아닙니다.

## 비용

| 항목 | 무료 범위 | 이 구성의 사용량 |
| --- | --- | --- |
| Cloudflare Workers Free | 정적 자산 요청은 횟수 제한 없이 무료. Worker 스크립트 호출만 하루 10만 건 제한 | Worker 스크립트를 두지 않으므로 해당 없음 |
| GitHub Actions(비공개 저장소) | 계정 플랜의 월 무료 시간 | 배포 1회 1분 안팎. `site/` 등 페이지 파일이 바뀐 `main` 반영 때만 실행 |

비용이 생기는 자리는 세 곳뿐이고, 기본값으로는 모두 막혀 있습니다.

- GitHub Actions 지출 한도(Settings → Billing → Budgets)를 0달러보다 올린 경우. 기본값 0달러에서는 무료 시간을 넘기면 작업이 멈출 뿐 청구되지 않습니다
- Cloudflare에서 Workers Paid로 올린 경우. Free 플랜은 카드 없이 쓰며 한도를 넘으면 요청이 거절될 뿐입니다
- 도메인을 사는 경우. `workers.dev` 주소는 무료입니다

배포 작업은 `pnpm install`을 하지 않습니다. Electron 등 의존성 없이 `scripts/build-site.mjs`로 정적 파일만 만들고, 고정 버전 `wrangler`로 올립니다.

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
