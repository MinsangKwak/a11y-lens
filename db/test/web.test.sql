-- web.sql 의 한도 · 격리 · 삭제를 빈 Postgres 에서 확인한다. 실행법은 docs/DEPLOY.md 의 "DB 함수 확인" 에 있다.
-- Supabase 가 주는 것(auth 스키마, 역할)만 흉내 내고, 검사 대상은 web.sql 을 그대로 읽는다.
-- 기대와 다르면 예외로 멈춘다. 끝까지 가면 마지막 줄에 "web.sql 확인 통과" 가 찍힌다
\set ON_ERROR_STOP on

create schema auth;
create table auth.users (id uuid primary key);
create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('session_id', nullif(current_setting('request.jwt.claim.session_id', true), '')) $$;
create role anon;
create role authenticated;
grant usage on schema public, auth to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;

\ir ../web.sql
\ir ../web-files.sql

insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
-- a 계정의 로그인 둘(a1 이 먼저, a2 가 나중)과 b 계정의 로그인 하나
insert into auth.sessions values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', now());

create function pg_temp.expect(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then
    raise exception '실패: % — 기대 %, 실제 %', label, want, got;
  end if;
end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';

-- 자리를 잡지 않은 로그인은 아무것도 하지 못한다
do $$
begin
  perform public.web_status('v1');
  raise exception '실패: 자리를 잡지 않은 로그인이 상태를 읽었다';
exception when invalid_authorization_specification then null;
end $$;
select pg_temp.expect('로그인이 자리를 잡는다', public.web_claim_session(), true);

select pg_temp.expect('동의 전에는 시작하지 못한다', public.web_begin_scan('example.com', '/', 'v1')->>'reason', 'consent');
select pg_temp.expect('동의를 남긴다', public.web_agree('v1'), true);
select pg_temp.expect('다른 판의 동의는 동의가 아니다', (public.web_status('v2')->>'consent')::boolean, false);

-- 기준선 바로 아래(5번째)는 되고 바로 위(6번째)는 막힌다
select public.web_begin_scan('example.com', '/' || n, 'v1') from generate_series(1, 4) n;
select pg_temp.expect('5번째는 통과한다', (public.web_begin_scan('example.com', '/5', 'v1')->>'ok')::boolean, true);
select pg_temp.expect('6번째는 한도에 걸린다', public.web_begin_scan('example.com', '/6', 'v1')->>'reason', 'quota');
select pg_temp.expect('막힌 검사는 세지 않는다', (public.web_status('v1')->>'used')::integer, 5);

-- 기록을 지워도 오늘 쓴 횟수는 돌아오지 않는다
select pg_temp.expect('기록을 전부 지운다', public.web_delete_scans(), 5);
select pg_temp.expect('지운 뒤에도 한도는 그대로다', public.web_begin_scan('example.com', '/again', 'v1')->>'reason', 'quota');

-- 스스로 사용량을 되돌리거나 검사권을 만들 수 없다
do $$
begin
  begin
    update public.web_usage set scans = 0;
    raise exception '실패: 사용량을 직접 고쳤다';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.web_entitlements (owner, bonus_scans) values (auth.uid(), 100);
    raise exception '실패: 검사권을 직접 만들었다';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 추가 검사권은 하루 한도를 다 쓴 뒤에 한 번씩 줄어든다
reset role;
insert into public.web_entitlements (owner, bonus_scans) values ('00000000-0000-0000-0000-00000000000a', 1);
set role authenticated;
select pg_temp.expect('검사권이 있으면 한도 뒤에도 통과한다', (public.web_begin_scan('example.com', '/bonus', 'v1')->>'ok')::boolean, true);
select pg_temp.expect('검사권을 다 쓰면 다시 막힌다', public.web_begin_scan('example.com', '/bonus2', 'v1')->>'reason', 'quota');

-- 스타일시트는 정해 둔 장수까지만 센다
select public.web_use_asset((select id from public.web_url_scans limit 1), 2);
select pg_temp.expect('2장째는 통과한다', public.web_use_asset((select id from public.web_url_scans limit 1), 2), true);
select pg_temp.expect('3장째는 막힌다', public.web_use_asset((select id from public.web_url_scans limit 1), 2), false);

-- 결과 수치는 한 번만, 작은 것만 받는다
select pg_temp.expect('큰 요약은 받지 않는다', public.web_finish_scan((select id from public.web_url_scans limit 1), jsonb_build_object('x', repeat('a', 500))), false);
select pg_temp.expect('요약을 남긴다', public.web_finish_scan((select id from public.web_url_scans limit 1), '{"fail":3}'), true);
select pg_temp.expect('두 번 쓰지 못한다', public.web_finish_scan((select id from public.web_url_scans limit 1), '{"fail":0}'), false);

-- 다른 계정은 남의 줄을 보지도, 남의 검사에 스타일시트를 달지도 못한다
reset role;
select id as scan_a from public.web_url_scans limit 1 \gset
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000b1';
select public.web_claim_session();
select pg_temp.expect('남의 기록은 보이지 않는다', (select count(*) from public.web_url_scans), 0::bigint);
select pg_temp.expect('남의 검사에 딸려 받지 못한다', public.web_use_asset(:'scan_a', 12), false);
select pg_temp.expect('남의 기록을 지우지 못한다', public.web_delete_scans(:'scan_a'), 0);

-- 보관 개수를 넘기면 오래된 것부터 지운다. 한도를 넉넉히 준 요금제로 본다
reset role;
insert into public.web_plans values ('probe', 100, 3, 30);
insert into public.web_entitlements (owner, plan) values ('00000000-0000-0000-0000-00000000000b', 'probe');
set role authenticated;
select public.web_agree('v1');
select public.web_begin_scan('example.com', '/' || n, 'v1') from generate_series(1, 5) n;
select pg_temp.expect('보관 개수만큼만 남는다', (select count(*) from public.web_url_scans), 3::bigint);

-- ── 파일 검사 기록과 원본(web-files.sql) ─────────────────────────────────────
-- 경계를 작은 숫자로 보려고 시험용 요금제의 한도를 줄인다: 원본 한 개 10바이트, 합계 25바이트
reset role;
update public.web_plans set stored_scans = 100, file_bytes = 10, storage_bytes = 25 where plan = 'probe';
set role authenticated;
select pg_temp.expect('파일 저장도 동의 전에는 받지 않는다', public.web_begin_file('zip', 'a.zip', 10, 1, '{}', 'f1')->>'reason', 'consent');
select public.web_agree('f1');
select pg_temp.expect('이름이 없으면 받지 않는다', public.web_begin_file('zip', '', 10, 1, '{}', 'f1')->>'reason', 'invalid');
select pg_temp.expect('모르는 형식은 받지 않는다', public.web_begin_file('exe', 'a.exe', 10, 1, '{}', 'f1')->>'reason', 'invalid');

-- 원본 한 개의 한도: 바로 아래(10)는 원본을 두고 바로 위(11)는 요약만 남긴다
select public.web_begin_file('zip', 'site.zip', 10, 2, '{"fail":1}', 'f1') as made \gset
select pg_temp.expect('한도와 같은 크기는 원본을 둔다', (:'made'::jsonb->>'store')::boolean, true);
select (:'made'::jsonb->>'id')::uuid as zip_id \gset
select public.web_begin_file('zip', 'big.zip', 11, 2, '{"fail":1}', 'f1') as big \gset
select pg_temp.expect('한도를 넘으면 요약만 남긴다', :'big'::jsonb->>'why', 'size');
select pg_temp.expect('요약만 남긴 줄은 용량을 쓰지 않는다', (public.web_file_status('f1')->>'usedBytes')::bigint, 10::bigint);

-- 조각은 순서대로, 밝힌 크기까지만 받는다. 10바이트짜리 가장 작은 ZIP 꼴: PK0304 + PK0506 + 00 00
select pg_temp.expect('순서가 아닌 조각은 받지 않는다', public.web_put_chunk(:'zip_id', 1, encode('\x504b0304'::bytea, 'base64')), false);
select pg_temp.expect('첫 조각을 받는다', public.web_put_chunk(:'zip_id', 0, encode('\x504b0304504b'::bytea, 'base64')), true);
select pg_temp.expect('밝힌 크기를 넘는 조각은 받지 않는다', public.web_put_chunk(:'zip_id', 1, encode('\x0506000000'::bytea, 'base64')), false);
select pg_temp.expect('확인 전의 원본은 내려 주지 않는다', public.web_file_chunk(:'zip_id', 0, 100), null::text);
select pg_temp.expect('크기가 모자라면 닫지 못하고 원본을 버린다', public.web_seal_file(:'zip_id'), false);
select pg_temp.expect('버린 원본은 용량을 돌려준다', (public.web_file_status('f1')->>'usedBytes')::bigint, 0::bigint);

select (public.web_begin_file('zip', 'site.zip', 10, 2, '{"fail":1}', 'f1')->>'id')::uuid as zip_id \gset
select public.web_put_chunk(:'zip_id', 0, encode('\x504b0304504b'::bytea, 'base64'));
select pg_temp.expect('마지막 조각을 받는다', public.web_put_chunk(:'zip_id', 1, encode('\x05060000'::bytea, 'base64')), true);
select pg_temp.expect('크기와 형식이 맞으면 닫는다', public.web_seal_file(:'zip_id'), true);
select pg_temp.expect('닫은 뒤에는 더 받지 않는다', public.web_put_chunk(:'zip_id', 2, encode('\x00'::bytea, 'base64')), false);
select pg_temp.expect('원본을 조각으로 돌려준다', decode(public.web_file_chunk(:'zip_id', 0, 6), 'base64') || decode(public.web_file_chunk(:'zip_id', 1, 6), 'base64'), '\x504b0304504b05060000'::bytea);

-- 이름이 아니라 내용으로 형식을 본다
select (public.web_begin_file('zip', 'fake.zip', 10, 1, '{}', 'f1')->>'id')::uuid as fake_id \gset
select public.web_put_chunk(:'fake_id', 0, encode('<p>zip 아님'::bytea, 'base64'));
select pg_temp.expect('ZIP 이 아닌 내용은 ZIP 으로 두지 않는다', public.web_seal_file(:'fake_id'), false);
select (public.web_begin_file('html', 'page.html', 5, 1, '{}', 'f1')->>'id')::uuid as html_id \gset
select public.web_put_chunk(:'html_id', 0, encode('<p>a\000'::bytea, 'base64'));
select pg_temp.expect('0 바이트가 든 것은 HTML 로 두지 않는다', public.web_seal_file(:'html_id'), false);
select (public.web_begin_file('html', 'page.html', 5, 1, '{}', 'f1')->>'id')::uuid as html_id \gset
select public.web_put_chunk(:'html_id', 0, encode('<p>a '::bytea, 'base64'));
select pg_temp.expect('글자로 된 HTML 은 둔다', public.web_seal_file(:'html_id'), true);

-- 계정 합계의 한도: 지금 15. 10 을 더해 25(한도와 같음)는 되고, 1 을 더 넣으면 요약만 남긴다
select pg_temp.expect('합계가 한도와 같아질 때까지 둔다', (public.web_begin_file('zip', 'b.zip', 10, 1, '{}', 'f1')->>'store')::boolean, true);
select pg_temp.expect('합계를 넘기면 요약만 남긴다', public.web_begin_file('html', 'c.html', 1, 1, '{}', 'f1')->>'why', 'storage');

-- 하루 건수는 기록을 지워도 줄지 않는다. 49건을 쓴 상태에서 50번째는 되고 51번째는 지운 뒤에도 안 된다
reset role;
update public.web_usage set files = 49 where owner = '00000000-0000-0000-0000-00000000000b';
set role authenticated;
select pg_temp.expect('하루 50번째는 받는다', (public.web_begin_file('html', 'd.html', 1, 1, '{}', 'f1')->>'ok')::boolean, true);
select public.web_delete_files((select id from public.web_file_scans where name = 'd.html'));
select pg_temp.expect('지워도 51번째는 받지 않는다', public.web_begin_file('html', 'e.html', 1, 1, '{}', 'f1')->>'reason', 'rate');

-- 직접 쓰지 못한다
do $$
begin
  update public.web_file_scans set keep = true;
  raise exception '실패: 파일 기록을 직접 고쳤다';
exception when insufficient_privilege then null;
end $$;

-- 한 계정은 한 로그인만 쓴다. 나중 로그인이 자리를 가져가면 앞선 로그인은 읽기도 쓰기도 막힌다
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('자리를 가진 로그인은 기록을 본다', (select count(*) from public.web_url_scans), 1::bigint);
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect('나중 로그인이 자리를 가져간다', public.web_claim_session(), true);
select pg_temp.expect('나중 로그인이 기록을 본다', (select count(*) from public.web_url_scans), 1::bigint);
select pg_temp.expect('남의 원본은 내려받지 못한다', public.web_file_chunk(:'zip_id', 0, 100), null::text);
select pg_temp.expect('남의 파일 기록은 보이지 않는다', (select count(*) from public.web_file_scans), 0::bigint);
select pg_temp.expect('남의 파일 기록을 지우지 못한다', public.web_delete_files(:'zip_id'), 0);
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('밀려난 로그인은 기록을 보지 못한다', (select count(*) from public.web_url_scans), 0::bigint);
select pg_temp.expect('밀려난 로그인은 결과를 남기지 못한다', public.web_finish_scan((select id from public.web_url_scans limit 1), '{"fail":1}'), false);
select pg_temp.expect('먼저 만든 로그인은 자리를 되찾지 못한다', public.web_claim_session(), false);
select pg_temp.expect('밀려난 로그인은 파일 기록을 보지 못한다', (select count(*) from public.web_file_scans), 0::bigint);
do $$
begin
  perform public.web_begin_scan('example.com', '/old', 'v1');
  raise exception '실패: 밀려난 로그인이 검사를 시작했다';
exception when invalid_authorization_specification then null;
end $$;
-- 남의 세션 번호를 실은 토큰으로는 자리를 잡지 못한다
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.expect('남의 세션으로는 자리를 잡지 못한다', public.web_claim_session(), false);

-- 로그인하지 않은 호출은 함수에 닿지 못한다
reset role;
set role anon;
set request.jwt.claim.sub = '';
do $$
begin
  perform public.web_status('v1');
  raise exception '실패: 로그인 없이 상태를 읽었다';
exception when insufficient_privilege then null;
end $$;

-- 계정을 지우면 그 계정의 줄이 전부 사라진다
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.expect('파일 기록 한 건을 원본과 함께 지운다', public.web_delete_files(:'zip_id'), 1);
select pg_temp.expect('지운 만큼 용량이 돌아온다', (public.web_file_status('f1')->>'usedBytes')::bigint, 15::bigint);
select public.web_delete_account();
reset role;
select pg_temp.expect('지운 계정의 파일 기록과 원본이 남지 않는다', (select count(*) from public.web_file_scans where owner = '00000000-0000-0000-0000-00000000000b'), 0::bigint);
select pg_temp.expect('지운 계정의 기록이 남지 않는다', (select count(*) from public.web_url_scans where owner = '00000000-0000-0000-0000-00000000000b'), 0::bigint);
select pg_temp.expect('다른 계정의 기록은 그대로다', (select count(*) from public.web_url_scans where owner = '00000000-0000-0000-0000-00000000000a'), 1::bigint);

select 'web.sql 확인 통과' as result;
