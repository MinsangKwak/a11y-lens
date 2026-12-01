-- web-extras.sql 의 한도 · 만료 · 격리 · 삭제를 빈 Postgres 에서 확인한다. 실행법은 project/docs/DEPLOY.md 의 "DB 함수 확인" 에 있다.
-- web.test.sql 과 따로, 새 DB 에서 돌린다. 끝까지 가면 마지막 줄에 "web-extras.sql 확인 통과" 가 찍힌다
\set ON_ERROR_STOP on

create schema auth;
create table auth.users (id uuid primary key);
create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('session_id', nullif(current_setting('request.jwt.claim.session_id', true), '')) $$;
-- 역할은 DB 가 아니라 서버 전체에 있다. web.test.sql 을 먼저 돌린 서버에서도 돌도록 없을 때만 만든다
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
grant usage on schema public, auth to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;

\ir ../web.sql
\ir ../web-files.sql
\ir ../web-extras.sql

insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into auth.sessions values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', now());

create function pg_temp.expect(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then
    raise exception '실패: % — 기대 %, 실제 %', label, want, got;
  end if;
end $$;
-- 시험용 지문. 글자 하나를 64번 되풀이하거나 번호를 채운다
create function pg_temp.h(n integer) returns text language sql as $$ select lpad(to_hex(n), 64, '0') $$;
grant execute on function pg_temp.h(integer) to anon, authenticated;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('로그인이 자리를 잡는다', public.web_claim_session(), true);

-- ── 공유 링크 ──
select pg_temp.expect('공유 동의 전에는 만들지 못한다', public.web_share_create(pg_temp.h(1), '화면', 80, '{"a":1}', 7, 's1')->>'reason', 'consent');
select pg_temp.expect('주소 검사 동의는 공유 동의가 아니다', public.web_agree('v1'), true);
select pg_temp.expect('다른 동의로는 만들지 못한다', public.web_share_create(pg_temp.h(1), '화면', 80, '{"a":1}', 7, 's1')->>'reason', 'consent');
select public.web_agree('s1');
select pg_temp.expect('고를 수 없는 기간은 받지 않는다', public.web_share_create(pg_temp.h(1), '화면', 80, '{"a":1}', 2, 's1')->>'reason', 'invalid');
select pg_temp.expect('점수는 100 까지 받는다', (public.web_share_create(pg_temp.h(1), '화면', 100, '{"a":1}', 7, 's1')->>'ok')::boolean, true);
select pg_temp.expect('101 점은 받지 않는다', public.web_share_create(pg_temp.h(9), '화면', 101, '{"a":1}', 7, 's1')->>'reason', 'invalid');
select pg_temp.expect('지문이 아닌 값은 받지 않는다', public.web_share_create('abc', '화면', 80, '{"a":1}', 7, 's1')->>'reason', 'invalid');
select pg_temp.expect('객체가 아닌 결과는 받지 않는다', public.web_share_create(pg_temp.h(9), '화면', 80, '[1]', 7, 's1')->>'reason', 'invalid');
-- 기준선 바로 아래(5번째)는 되고 바로 위(6번째)는 막힌다
select public.web_share_create(pg_temp.h(n), '화면 ' || n, null, '{"a":1}', 1, 's1') from generate_series(2, 4) n;
select pg_temp.expect('5번째 링크는 만든다', (public.web_share_create(pg_temp.h(5), '화면 5', 70, '{"a":1}', 30, 's1')->>'ok')::boolean, true);
select pg_temp.expect('6번째 링크는 한도에 걸린다', public.web_share_create(pg_temp.h(6), '화면 6', 70, '{"a":1}', 30, 's1')->>'reason', 'limit');
select pg_temp.expect('주인은 목록의 칸만 읽는다', (select count(*) from (select id, title, score, created_at, expires_at from public.web_shares) t), 5::bigint);
do $$
begin
  perform token_hash from public.web_shares limit 1;
  raise exception '실패: 주인이 링크의 지문을 읽었다';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  insert into public.web_shares (owner, token_hash, title, report, expires_at) values (auth.uid(), pg_temp.h(77), 'x', '{}', now() + interval '1 day');
  raise exception '실패: 함수를 거치지 않고 링크를 만들었다';
exception when insufficient_privilege then null;
end $$;
select id as share_id from public.web_shares where title = '화면' \gset

-- 로그인하지 않은 사람은 지문으로만 읽는다
reset role;
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect('지문이 맞으면 결과를 읽는다', public.web_shared(pg_temp.h(1))->>'title', '화면');
select pg_temp.expect('만든 사람은 돌려주지 않는다', public.web_shared(pg_temp.h(1)) ? 'owner', false);
select pg_temp.expect('없는 지문은 null 이다', public.web_shared(pg_temp.h(99)), null::jsonb);
select pg_temp.expect('배지는 점수만 준다', public.web_share_score(:'share_id'), '{"score": 100}'::jsonb);
do $$
begin
  perform 1 from public.web_shares limit 1;
  raise exception '실패: 로그인 없이 공유 표를 읽었다';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  perform public.web_share_delete(null);
  raise exception '실패: 로그인 없이 링크를 지웠다';
exception when insufficient_privilege then null;
end $$;

-- 기간이 지난 링크는 열리지 않고, 새로 만들 때 자리를 비워 준다
reset role;
update public.web_shares set expires_at = now() - interval '1 second' where token_hash = pg_temp.h(1);
update public.web_shares set expires_at = now() + interval '1 second' where token_hash = pg_temp.h(2);
set role anon;
select pg_temp.expect('방금 지난 링크는 열리지 않는다', public.web_shared(pg_temp.h(1)), null::jsonb);
select pg_temp.expect('아직 남은 링크는 열린다', public.web_shared(pg_temp.h(2))->>'title', '화면 2');
select pg_temp.expect('지난 링크의 배지는 점수가 없다', public.web_share_score(:'share_id'), null::jsonb);
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect('지난 링크의 자리에 새로 만든다', (public.web_share_create(pg_temp.h(6), '화면 6', 70, '{"a":1}', 30, 's1')->>'ok')::boolean, true);

-- 남의 링크는 보이지도 지워지지도 않는다
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000b1';
select public.web_claim_session();
select pg_temp.expect('남의 링크는 목록에 없다', (select count(*) from (select id from public.web_shares) t), 0::bigint);
select pg_temp.expect('남의 링크는 지우지 못한다', public.web_share_delete(null), 0);

-- ── API 키 ──
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('앞 글자 꼴이 틀리면 받지 않는다', public.web_key_create('키', 'xx_abcdef', pg_temp.h(101))->>'reason', 'invalid');
select pg_temp.expect('이름이 비면 받지 않는다', public.web_key_create('  ', 'al_abcdef', pg_temp.h(101))->>'reason', 'invalid');
select public.web_key_create('첫 키', 'al_abcdef', pg_temp.h(101))->>'id' as key_id \gset
select pg_temp.expect('2번째 키는 만든다', (public.web_key_create('둘째 키', 'al_ghijkl', pg_temp.h(102))->>'ok')::boolean, true);
select pg_temp.expect('3번째 키는 한도에 걸린다', public.web_key_create('셋째 키', 'al_mnopqr', pg_temp.h(103))->>'reason', 'limit');
do $$
begin
  perform key_hash from public.web_api_keys limit 1;
  raise exception '실패: 주인이 키의 지문을 읽었다';
exception when insufficient_privilege then null;
end $$;
-- 키 주인의 기록을 한 건 만들어 둔다
select public.web_begin_scan('example.com', '/', 'v1')->>'id' as scan_id \gset
select pg_temp.expect('결과를 남긴다', public.web_finish_scan(:'scan_id', '{"score":80,"fail":1}'), true);

reset role;
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect('없는 키는 거절한다', public.web_key_call(pg_temp.h(999), 'usage')->>'reason', 'key');
select pg_temp.expect('첫 호출을 센다', (public.web_key_call(pg_temp.h(101), 'usage')->>'used')::integer, 1);
select pg_temp.expect('사용량만 물으면 기록은 주지 않는다', public.web_key_call(pg_temp.h(101), 'usage') ? 'scans', false);
select pg_temp.expect('기록에는 키 주인의 것만 있다', jsonb_array_length(public.web_key_call(pg_temp.h(101), 'scans')->'scans'), 1);
select pg_temp.expect('기록은 호스트 · 경로 · 시각 · 수치뿐이다', (select array_agg(k order by k) from jsonb_object_keys(public.web_key_call(pg_temp.h(101), 'scans')->'scans'->0) k), array['at', 'host', 'path', 'summary']);
reset role;
-- 기준선 바로 아래(100번째)는 되고 바로 위(101번째)는 막힌다
update public.web_api_usage set calls = 99 where key_id = :'key_id';
set role anon;
select pg_temp.expect('100번째 호출은 통과한다', (public.web_key_call(pg_temp.h(101), 'usage')->>'used')::integer, 100);
select pg_temp.expect('101번째 호출은 한도에 걸린다', public.web_key_call(pg_temp.h(101), 'usage')->>'reason', 'quota');
select pg_temp.expect('막힌 호출은 세지 않는다', (select public.web_key_call(pg_temp.h(101), 'scans')->>'reason'), 'quota');
select pg_temp.expect('다른 키의 한도는 따로다', (public.web_key_call(pg_temp.h(102), 'usage')->>'used')::integer, 1);
reset role;
select pg_temp.expect('호출 수는 100 에서 멈춘다', (select calls from public.web_api_usage where key_id = :'key_id'), 100);
-- 날이 바뀌면 다시 센다
update public.web_api_usage set day = day - 1 where key_id = :'key_id';
set role anon;
select pg_temp.expect('다음 날은 1 부터 센다', (public.web_key_call(pg_temp.h(101), 'usage')->>'used')::integer, 1);

reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.expect('남의 키는 끄지 못한다', public.web_key_revoke(:'key_id'), false);
select pg_temp.expect('남의 키는 목록에 없다', jsonb_array_length(public.web_keys()->'keys'), 0);
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('목록에 오늘 호출 수가 있다', (select (k->>'today')::integer from jsonb_array_elements(public.web_keys()->'keys') k where k->>'id' = :'key_id'), 1);
select pg_temp.expect('내 키를 끈다', public.web_key_revoke(:'key_id'), true);
select pg_temp.expect('끈 키는 다시 끄지 않는다', public.web_key_revoke(:'key_id'), false);
select pg_temp.expect('끈 자리에 새 키를 만든다', (public.web_key_create('새 키', 'al_stuvwx', pg_temp.h(104))->>'ok')::boolean, true);
reset role;
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect('끈 키는 거절한다', public.web_key_call(pg_temp.h(101), 'usage')->>'reason', 'key');

-- ── 재검사 목록 ──
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('경로가 / 로 시작하지 않으면 받지 않는다', public.web_watch_add('example.com', 'x')->>'reason', 'invalid');
select public.web_watch_add('example.com', '/')->>'id' as watch_id \gset
select pg_temp.expect('이미 검사한 주소는 그 점수에서 시작한다', (select last_score from public.web_watches where id = :'watch_id'), 80);
select pg_temp.expect('같은 주소는 한 줄로 둔다', public.web_watch_add('example.com', '/')->>'id', :'watch_id');
select public.web_watch_add('example.com', '/b');
select pg_temp.expect('3번째 주소는 넣는다', (public.web_watch_add('example.com', '/c')->>'ok')::boolean, true);
select pg_temp.expect('4번째 주소는 한도에 걸린다', public.web_watch_add('example.com', '/d')->>'reason', 'limit');
select pg_temp.expect('검사한 적 없는 주소는 점수가 비어 있다', (select last_score from public.web_watches where path = '/c'), null::integer);
select pg_temp.expect('이미 반영한 검사는 다시 반영하지 않는다', public.web_watch_record(:'scan_id'), null::jsonb);
-- 다시 검사하면 앞 점수와 이번 점수를 돌려준다
select public.web_begin_scan('example.com', '/', 'v1')->>'id' as scan2 \gset
select public.web_finish_scan(:'scan2', '{"score":65,"fail":4}');
select pg_temp.expect('앞 점수와 이번 점수를 돌려준다', public.web_watch_record(:'scan2'), '{"previous": 80, "score": 65}'::jsonb);
select pg_temp.expect('앞 점수를 옮겨 둔다', (select prev_score from public.web_watches where id = :'watch_id'), 80);
select pg_temp.expect('같은 검사를 두 번 반영하지 않는다', public.web_watch_record(:'scan2'), null::jsonb);
-- 목록에 없는 주소의 검사는 아무것도 바꾸지 않는다
select public.web_begin_scan('example.com', '/other', 'v1')->>'id' as scan3 \gset
select public.web_finish_scan(:'scan3', '{"score":50}');
select pg_temp.expect('목록에 없는 주소는 null 이다', public.web_watch_record(:'scan3'), null::jsonb);
-- 점수가 아닌 값이 남은 검사는 점수를 비운다
select public.web_begin_scan('example.com', '/b', 'v1')->>'id' as scan4 \gset
select public.web_finish_scan(:'scan4', '{"score":101}');
select pg_temp.expect('100 을 넘는 점수는 비운다', public.web_watch_record(:'scan4')->'score', 'null'::jsonb);

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.expect('남의 목록은 보이지 않는다', (select count(*) from public.web_watches), 0::bigint);
select pg_temp.expect('남의 검사는 반영하지 못한다', public.web_watch_record(:'scan2'), null::jsonb);
select pg_temp.expect('남의 목록은 빼지 못한다', public.web_watch_remove(null), 0);
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claim.session_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect('한 줄을 뺀다', public.web_watch_remove(:'watch_id'), 1);
select pg_temp.expect('뺀 자리에 다시 넣는다', (public.web_watch_add('example.com', '/d')->>'ok')::boolean, true);

-- 계정을 지우면 공유 링크 · 키 · 호출 수 · 재검사 목록이 함께 사라진다
select public.web_delete_account();
reset role;
select pg_temp.expect('지운 계정의 공유 링크가 남지 않는다', (select count(*) from public.web_shares), 0::bigint);
select pg_temp.expect('지운 계정의 키가 남지 않는다', (select count(*) from public.web_api_keys), 0::bigint);
select pg_temp.expect('지운 계정의 호출 수가 남지 않는다', (select count(*) from public.web_api_usage), 0::bigint);
select pg_temp.expect('지운 계정의 재검사 목록이 남지 않는다', (select count(*) from public.web_watches), 0::bigint);
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect('지운 계정의 링크는 열리지 않는다', public.web_shared(pg_temp.h(2)), null::jsonb);
select pg_temp.expect('지운 계정의 키는 거절한다', public.web_key_call(pg_temp.h(102), 'usage')->>'reason', 'key');

reset role;
select 'web-extras.sql 확인 통과' as result;
