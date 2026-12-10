# 검사와 검증

변경한 기능에 맞춰 검사 명령을 선택합니다. `pnpm verify`는 공통 엔진과 CLI를, `pnpm site:test`는 웹 화면과 주소 검사·계정 API를 확인합니다. PR에는 실행한 명령, 실패 사례, 확인한 화면과 환경을 기록합니다.

## 로컬 검증

```sh
cd project
corepack enable
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps --only-shell chromium
pnpm verify
pnpm site:test
```

| 명령 | 확인하는 범위 |
| --- | --- |
| `pnpm verify` | 코드 규칙 확인(`pnpm lint`), 패키지 빌드, TypeScript 타입 검사, 같은 빌드 산출물을 사용하는 엔진·CLI 회귀 테스트 |
| `pnpm site:test` | 계정 기능을 끈 빌드와 켠 빌드, 분석 도구, 주소 검사·저장 API, API 문서와 Worker의 일치, 브라우저에서 수행하는 주요 사용자 흐름 |
| `psql -d webtest -f backend-cloudflare-workers/supabase/test/web.test.sql` | 빈 테스트용 PostgreSQL에서 실제 웹 SQL의 사용량 한도, 보관, 계정 간 격리와 삭제 동작 |
| `psql -d webextras -f backend-cloudflare-workers/supabase/test/web-extras.test.sql` | 새 DB에서 공유 링크·API 키·재검사 목록의 한도, 만료, 격리와 삭제 동작 |

`pnpm verify`와 `pnpm site:test`는 고정 시드로 속성 테스트를 실행합니다. 실패하면 시드와 입력값을 출력하므로 같은 조건으로 재현할 수 있습니다. 시드는 `PROP_SEED`, 실행 횟수는 `PROP_RUNS`로 바꿉니다. 확인하는 성질은 [불변 조건 문서](INVARIANTS.md)에 있습니다.

브라우저 테스트는 로컬 서버를 열고 모의 인증 서버와 검사 대상을 사용합니다. 배포 환경의 OAuth 콜백과 보관 작업은 [운영 확인 절차](DEPLOY.md)로 확인합니다.

### 주소 검사 부하·실패 회귀

`pnpm site:test`에 다음 시나리오가 포함됩니다. 동시성 테스트는 Worker 인스턴스 하나에서 실행합니다.

| 상황 | 기대 결과 |
| --- | --- |
| 32개 계정이 같은 주소를 동시에 요청 | 1건만 렌더링하고 나머지는 재시도를 안내합니다. 거절된 계정의 횟수는 그대로입니다. |
| 서로 다른 동적 경로 32개를 요청 | 최대 2개를 동시에 렌더링하고 그동안 별도의 정적 주소도 처리합니다. |
| 렌더러 혼잡, 시간 초과, 빈 화면 | 사용량 차감 없이 실패 원인을 표시합니다. 새 요청이 성공하면 한 번 차감합니다. |
| 잔여 1회인 계정으로 두 탭에서 동시 실행 | 완료 기록과 사용량을 한 번만 반영합니다. |
| 해시 경로의 본문이 늦게 표시됨 | 해당 화면의 텍스트와 명암비를 검사하고 계정 기록에서 쿼리와 해시를 제외합니다. |

## GitHub Actions

`.github/workflows/check.yml`은 Actions 화면에서 수동으로 실행합니다. 브라우저가 필요한 검사 외에도 빌드한 페이지를 로컬에서 열어 CLI로 접근성 검사를 수행합니다. `test:ci`를 별도로 사용할 때는 같은 실행에서 패키지 빌드를 먼저 완료합니다.

## 화면 변경 확인

- 키보드로 이동해 범위 선택, 대상 입력, 실행, 결과 확인을 끝까지 따릅니다. 단계가 바뀐 뒤 초점과 안내 문구를 확인합니다.
- PC·모바일 폭에서 메뉴를 열고 긴 선택자와 오류 메시지, 표, 원본 파일명이 잘리지 않는지 확인합니다.
- 기준 미달, 측정 불가, 검사 실패, 기록 없음 상태를 각각 확인합니다. 수정본으로 다시 검사해 이전 결과와의 대조도 확인합니다.
