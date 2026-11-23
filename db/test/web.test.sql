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

-- 한 계정은 한 로그인만 쓴다. 나중 로그인이 자리를 가져가면 앞선 로그인은 읽기도 쓰기도 막힌다
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('자리를 가진 로그인은 기록을 본다', (select count(*) from public.web_url_scans), 1::bigint);
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect('나중 로그인이 자리를 가져간다', public.web_claim_session(), true);
select pg_temp.expect('나중 로그인이 기록을 본다', (select count(*) from public.web_url_scans), 1::bigint);
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('밀려난 로그인은 기록을 보지 못한다', (select count(*) from public.web_url_scans), 0::bigint);
select pg_temp.expect('밀려난 로그인은 결과를 남기지 못한다', public.web_finish_scan((select id from public.web_url_scans limit 1), '{"fail":1}'), false);
select pg_temp.expect('먼저 만든 로그인은 자리를 되찾지 못한다', public.web_claim_session(), false);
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
select public.web_delete_account();
reset role;
select pg_temp.expect('지운 계정의 기록이 남지 않는다', (select count(*) from public.web_url_scans where owner = '00000000-0000-0000-0000-00000000000b'), 0::bigint);
select pg_temp.expect('다른 계정의 기록은 그대로다', (select count(*) from public.web_url_scans where owner = '00000000-0000-0000-0000-00000000000a'), 1::bigint);

select 'web.sql 확인 통과' as result;
