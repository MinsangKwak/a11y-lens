# 검사와 검증

웹 화면, 검사 엔진, 주소 검사와 계정 API를 각각 검증합니다. PR에는 실행한 명령, 실패 사례, 확인한 화면·환경을 기록합니다.

## 로컬 검증

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps --only-shell chromium
pnpm verify
pnpm site:test
```

| 명령 | 확인하는 범위 |
| --- | --- |
| `pnpm verify` | 패키지 빌드, TypeScript 타입 검사, 같은 빌드 산출물을 사용하는 엔진·CLI 회귀 테스트 |
| `pnpm site:test` | 계정 기능을 끈 빌드와 켠 빌드, 분석 도구, 주소 검사·저장 API, 브라우저에서 수행하는 주요 사용자 흐름 |
| `psql -d webtest -f db/test/web.test.sql` | 빈 테스트용 PostgreSQL에서 실제 웹 SQL의 사용량 한도, 보관, 계정 간 격리와 삭제 동작 |

브라우저 테스트는 로컬 서버를 열고 모의 인증 서버와 검사 대상을 사용합니다. 배포 환경의 OAuth 콜백과 보관 작업은 [운영 확인 절차](DEPLOY.md)로 확인합니다.

## GitHub Actions

`.github/workflows/check.yml`은 Actions 화면에서 수동으로 실행합니다. 브라우저가 필요한 검사 외에도 빌드한 페이지를 로컬에서 열어 CLI로 접근성 검사를 수행합니다. `test:ci`를 별도로 사용할 때는 같은 실행에서 패키지 빌드를 먼저 완료합니다.

## 화면 변경 확인

- 키보드로 이동해 범위 선택, 대상 입력, 실행, 결과 확인을 끝까지 따릅니다. 단계가 바뀐 뒤 초점과 안내 문구를 확인합니다.
- PC·모바일 폭에서 메뉴를 열고 긴 선택자와 오류 메시지, 표, 원본 파일명이 잘리지 않는지 확인합니다.
- 기준 미달, 측정 불가, 검사 실패, 기록 없음 상태를 각각 확인합니다. 수정본으로 다시 검사해 이전 결과와의 대조도 확인합니다.
