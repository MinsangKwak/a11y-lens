-- web.sql 의 한도 · 격리 · 삭제를 빈 Postgres 에서 확인한다. 실행법은 project/docs/DEPLOY.md 의 "DB 함수 확인" 에 있다.
-- Supabase 가 주는 것(auth 스키마, 역할)만 흉내 내고, 검사 대상은 web.sql 을 그대로 읽는다.
-- 기대와 다르면 예외로 멈춘다. 끝까지 가면 마지막 줄에 "web.sql 확인 통과" 가 찍힌다
\set ON_ERROR_STOP on

create schema auth;
create table auth.users (id uuid primary key, created_at timestamptz not null default now());
create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('session_id', nullif(current_setting('request.jwt.claim.session_id', true), '')) $$;
create role anon;
create role authenticated;
grant usage on schema public, auth to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;

\ir ../web.sql
\ir ../web-files.sql
\ir ../web-admin.sql
\ir ../web-visitors.sql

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

-- ── 방문 집계와 운영 수치(web-admin.sql) ────────────────────────────────────
-- 로그인하지 않은 방문도 센다. 받는 값의 꼴이 맞을 때만 센다
set role anon;
reset request.jwt.claim.sub;
reset request.jwt.claim.session_id;
select public.web_count_visit('/', 'direct');
select public.web_count_visit('/', 'direct');
select public.web_count_visit('/try/', 'resume');
select public.web_count_visit('/about/', 'internal');
select public.web_count_visit('/try/', 'ref:www.example.com');
-- 경로: 한 단계 화면 주소만. 24자까지는 받고 25자는 받지 않는다
select public.web_count_visit('/' || repeat('a', 24) || '/', 'direct');
select public.web_count_visit('/' || repeat('a', 25) || '/', 'direct');
select public.web_count_visit('/try/deep/', 'direct');
select public.web_count_visit('/try', 'direct');
select public.web_count_visit('/try/?q=1', 'direct');
select public.web_count_visit('https://evil.example.com/', 'direct');
-- 유입 표시: 80자까지는 받고 81자는 받지 않는다. 대문자 · 빈칸 · 기호는 받지 않는다
select public.web_count_visit('/guide/', repeat('b', 80));
select public.web_count_visit('/guide/', repeat('b', 81));
select public.web_count_visit('/guide/', 'Resume');
select public.web_count_visit('/guide/', 'a b');
select public.web_count_visit('/guide/', '<script>');
select public.web_count_visit(null, 'direct');
select public.web_count_visit('/', null);
-- 표는 함수로만 다룬다. 직접 읽거나 쓰지 못하고, 운영 수치도 받지 못한다
do $$
begin
  begin
    perform 1 from public.web_visits;
    raise exception '실패: 로그인하지 않은 사람이 방문 집계를 읽었다';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.web_visits (day, path, source, hits) values (current_date, '/', 'forged', 1000);
    raise exception '실패: 로그인하지 않은 사람이 방문 집계를 직접 썼다';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.web_admin_stats(30);
    raise exception '실패: 로그인하지 않은 사람이 운영 수치 함수를 불렀다';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select pg_temp.expect('꼴이 맞는 방문만 센다', (select sum(hits) from public.web_visits), 7::bigint);
select pg_temp.expect('같은 날 · 경로 · 유입은 한 줄에 더한다', (select hits from public.web_visits where path = '/' and source = 'direct'), 2);
select pg_temp.expect('방문 집계의 줄 수', (select count(*) from public.web_visits), 6::bigint);

-- 하루에 생기는 줄은 400개까지다. 이미 있는 줄은 그 뒤에도 계속 센다
insert into public.web_visits (day, path, source, hits) select public.web_today(), '/', 'fill-' || g, 1 from generate_series(1, 393) g;
select pg_temp.expect('한도 바로 아래의 줄 수', (select count(*) from public.web_visits where day = public.web_today()), 399::bigint);
set role anon;
select public.web_count_visit('/', 'row-400');
select public.web_count_visit('/', 'row-401');
select public.web_count_visit('/', 'direct');
reset role;
select pg_temp.expect('400번째 줄은 생긴다', (select count(*) from public.web_visits where source = 'row-400'), 1::bigint);
select pg_temp.expect('401번째 줄은 생기지 않는다', (select count(*) from public.web_visits where source = 'row-401'), 0::bigint);
select pg_temp.expect('한도에 닿아도 있던 줄은 센다', (select hits from public.web_visits where day = public.web_today() and path = '/' and source = 'direct'), 3);
delete from public.web_visits where source like 'fill-%' or source like 'row-%';
-- 기간 밖의 방문은 수치에 넣지 않는다. 30일 창의 첫날은 넣고 그 전날은 뺀다
insert into public.web_visits (day, path, source, hits) values (public.web_today() - 29, '/', 'edge-in', 10), (public.web_today() - 30, '/', 'edge-out', 100);

-- 운영자가 아닌 계정은 로그인해도 수치를 받지 못한다
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect('운영자가 아니면 수치가 없다', public.web_admin_stats(30), null::jsonb);
do $$
begin
  begin
    insert into public.web_admins (owner) values ('00000000-0000-0000-0000-00000000000a');
    raise exception '실패: 스스로 운영자가 됐다';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
insert into public.web_admins (owner) values ('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select pg_temp.expect('운영자는 조회 수를 받는다', (public.web_admin_stats(30)->>'views')::integer, 18);
select pg_temp.expect('유입은 사이트 안 이동을 뺀다', (public.web_admin_stats(30)->>'entries')::integer, 17);
select pg_temp.expect('날짜별 줄은 기간의 날 수만큼이다', jsonb_array_length(public.web_admin_stats(30)->'byDay'), 30);
select pg_temp.expect('오늘의 조회 수', (public.web_admin_stats(30)->'byDay'->29->>'views')::integer, 8);
select pg_temp.expect('가장 많은 유입이 먼저 온다', public.web_admin_stats(30)->'bySource'->0->>'source', 'edge-in');
select pg_temp.expect('기간은 1일부터 400일까지로 맞춘다', (public.web_admin_stats(1000)->>'days')::integer, 400);
select pg_temp.expect('기간의 아래 끝은 1일이다', (public.web_admin_stats(0)->>'days')::integer, 1);
select pg_temp.expect('90일 창에는 앞선 방문도 든다', (public.web_admin_stats(90)->>'views')::integer, 118);
-- 주별 추이. 주의 합이 기간의 합과 같고, 마지막 주가 이번 주다
select pg_temp.expect('주별 조회의 합은 기간의 조회 수와 같다', (select sum((w->>'views')::integer) from jsonb_array_elements(public.web_admin_stats(30)->'byWeek') w), 18::bigint);
select pg_temp.expect('주별 유입의 합은 기간의 유입 수와 같다', (select sum((w->>'entries')::integer) from jsonb_array_elements(public.web_admin_stats(30)->'byWeek') w), 17::bigint);
select pg_temp.expect('마지막 주는 이번 주 월요일에 시작한다', (public.web_admin_stats(30)->'byWeek'->-1->>'week')::date, date_trunc('week', public.web_today()::timestamp)::date);
select pg_temp.expect('주별 가입의 합은 기간 안의 가입 수와 같다', (select sum((w->>'signups')::integer) from jsonb_array_elements(public.web_admin_stats(30)->'byWeek') w), 1::bigint);
-- 검사 건수는 기록이 지워져도 남는다. 앞의 시험에서 만든 주소 검사 · 파일 검사가 건수로 잡혀 있다
select pg_temp.expect('검사 건수는 기록 삭제와 무관하게 남는다', (public.web_admin_stats(30)->>'scans')::integer >= (public.web_admin_stats(30)->>'urlScans')::integer and (public.web_admin_stats(30)->>'scans')::integer > 0, true);
select pg_temp.expect('파일 검사 건수도 남는다', (public.web_admin_stats(30)->>'files')::integer > 0, true);
select pg_temp.expect('주별 검사의 합은 기간의 검사 건수와 같다', (select sum((w->>'scans')::integer) from jsonb_array_elements(public.web_admin_stats(30)->'byWeek') w), (public.web_admin_stats(30)->>'scans')::bigint);
do $$
begin
  begin
    perform 1 from public.web_daily_counts;
    raise exception '실패: 운영 함수 밖에서 날짜별 검사 건수를 읽었다';
  exception when insufficient_privilege then null;
  end;
end $$;
select pg_temp.expect('가입 계정 수', (public.web_admin_stats(30)->>'accounts')::integer, 1);
select pg_temp.expect('수치에 이메일 · 주소가 섞이지 않는다', public.web_admin_stats(30)::text ~ 'site\.example|@', false);
-- 밀려난 로그인으로는 운영자도 받지 못한다
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('밀려난 로그인은 수치가 없다', public.web_admin_stats(30), null::jsonb);
reset role;

-- ── 방문자 수와 접속 환경의 합계(web-visitors.sql) ──────────────────────────
set role anon;
reset request.jwt.claim.sub;
reset request.jwt.claim.session_id;
-- 처음 온 브라우저 하나, 다시 온 브라우저 하나, 같은 날 두 번째 화면 하나
select public.web_count_view('/', 'direct', array['hour:09', 'visitor:day', 'visitor:week', 'visitor:month', 'visitor:new', 'device:desktop', 'browser:Chrome', 'os:Windows', 'country:KR', 'lang:ko']);
select public.web_count_view('/try/', 'ref:www.example.com', array['hour:09', 'visitor:day', 'visitor:back', 'gap:2-7', 'device:mobile', 'browser:Safari', 'os:iOS', 'country:US', 'lang:en']);
select public.web_count_view('/guide/', 'internal', array['hour:10']);
-- 로봇과 운영자의 조회는 화면 조회로 세지 않는다
select public.web_count_view(null, null, array['bot:GPTBot']);
select public.web_count_view(null, null, array['bot:GPTBot']);
select public.web_count_view(null, null, array['internal:view']);
-- 꼴이 다른 값은 버린다. 갈래 이름 · 빈 이름 · 기호 · 33자 · 쌍점 없는 값 · null
select public.web_count_view(null, null, array['person:1234', 'visitor:', 'country:K R', 'bot:<script>', 'bot:' || repeat('a', 33), 'visitor', ':day', null]);
select public.web_count_view(null, null, array['bot:' || repeat('a', 32)]);
-- 한 번에 12개를 넘기면 합계를 올리지 않는다. 조회는 센다
select public.web_count_view('/about/', 'direct', array['hour:01', 'hour:02', 'hour:03', 'hour:04', 'hour:05', 'hour:06', 'hour:07', 'hour:08', 'hour:11', 'hour:12', 'hour:13', 'hour:14', 'hour:15']);
select public.web_count_view('/about/', 'direct', null);
-- 표는 함수로만 다룬다
do $$
begin
  begin
    perform 1 from public.web_visit_facets;
    raise exception '실패: 로그인하지 않은 사람이 방문자 합계를 읽었다';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.web_visit_facets (day, kind, key, hits) values (current_date, 'visitor', 'day', 1000);
    raise exception '실패: 로그인하지 않은 사람이 방문자 합계를 직접 썼다';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.web_admin_insights(30);
    raise exception '실패: 로그인하지 않은 사람이 추가 수치 함수를 불렀다';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select pg_temp.expect('꼴이 맞는 합계만 남는다', (select count(*) from public.web_visit_facets), 21::bigint);
select pg_temp.expect('같은 날 · 갈래 · 이름은 한 줄에 더한다', (select hits from public.web_visit_facets where kind = 'bot' and key = 'GPTBot'), 2);
select pg_temp.expect('32자 이름은 받는다', (select count(*) from public.web_visit_facets where key = repeat('a', 32)), 1::bigint);
select pg_temp.expect('12개를 넘긴 요청의 합계는 없다', (select count(*) from public.web_visit_facets where kind = 'hour' and key = '01'), 0::bigint);
select pg_temp.expect('조회는 예전 함수가 그대로 센다', (select sum(hits) from public.web_visits where path = '/about/' and source = 'direct' and day = public.web_today()), 2::bigint);
select pg_temp.expect('로봇 요청은 조회에 없다', (select count(*) from public.web_visits where source is null or path is null), 0::bigint);

-- 하루에 생기는 줄은 400개까지다. 이미 있는 줄은 그 뒤에도 계속 센다
insert into public.web_visit_facets (day, kind, key, hits) select public.web_today(), 'bot', 'fill-' || g, 1 from generate_series(1, 378) g;
set role anon;
select public.web_count_view(null, null, array['bot:row-400', 'bot:row-401', 'bot:GPTBot']);
reset role;
select pg_temp.expect('400번째 줄은 생긴다', (select count(*) from public.web_visit_facets where key = 'row-400'), 1::bigint);
select pg_temp.expect('401번째 줄은 생기지 않는다', (select count(*) from public.web_visit_facets where key = 'row-401'), 0::bigint);
select pg_temp.expect('한도에 닿아도 있던 줄은 센다', (select hits from public.web_visit_facets where kind = 'bot' and key = 'GPTBot'), 3);
delete from public.web_visit_facets where key like 'fill-%' or key like 'row-%' or key = repeat('a', 32);
-- 기간 밖의 합계는 넣지 않는다. 지난달 · 지난주의 방문자는 이번 달 · 이번 주에 넣지 않는다
insert into public.web_visit_facets (day, kind, key, hits) values
  (public.web_today() - 29, 'visitor', 'day', 10), (public.web_today() - 30, 'visitor', 'day', 100),
  (date_trunc('week', public.web_today()::timestamp)::date - 1, 'visitor', 'week', 50),
  (date_trunc('month', public.web_today()::timestamp)::date - 1, 'visitor', 'month', 70);

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.expect('운영자가 아니면 추가 수치가 없다', public.web_admin_insights(30), null::jsonb);
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect('기간의 방문자', (public.web_admin_insights(30)->>'visitors')::integer, 12);
select pg_temp.expect('오늘의 방문자', (public.web_admin_insights(30)->>'visitorsToday')::integer, 2);
select pg_temp.expect('이번 주에 처음 온 방문자', (public.web_admin_insights(30)->>'visitorsWeek')::integer, 1);
select pg_temp.expect('이번 달에 처음 온 방문자', (public.web_admin_insights(30)->>'visitorsMonth')::integer, 1);
select pg_temp.expect('처음 온 방문자', (public.web_admin_insights(30)->>'visitorsNew')::integer, 1);
select pg_temp.expect('다시 온 방문자', (public.web_admin_insights(30)->>'visitorsBack')::integer, 1);
select pg_temp.expect('운영자의 조회', (public.web_admin_insights(30)->>'internalViews')::integer, 1);
select pg_temp.expect('로봇 이름별 횟수', public.web_admin_insights(30)->'facets'->'bot', '[{"key": "GPTBot", "hits": 3}]'::jsonb);
select pg_temp.expect('나라는 많은 순서, 같으면 이름 순서', public.web_admin_insights(30)->'facets'->'country', '[{"key": "KR", "hits": 1}, {"key": "US", "hits": 1}]'::jsonb);
select pg_temp.expect('방문자 갈래는 접속 환경 목록에 섞지 않는다', public.web_admin_insights(30)->'facets' ? 'visitor', false);
select pg_temp.expect('날짜별 방문자의 합은 기간의 방문자와 같다', (select sum((d->>'visitors')::integer) from jsonb_array_elements(public.web_admin_insights(30)->'visitorsByDay') d), 12::bigint);
select pg_temp.expect('사용한 계정 수는 숫자다', jsonb_typeof(public.web_admin_insights(30)->'activeAccounts'), 'number');
select pg_temp.expect('추가 수치에 이메일 · 주소가 섞이지 않는다', public.web_admin_insights(30)::text ~ 'site\.example|@', false);
-- 밀려난 로그인으로는 운영자도 받지 못한다
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('밀려난 로그인은 추가 수치가 없다', public.web_admin_insights(30), null::jsonb);
reset role;

select 'web.sql 확인 통과' as result;
