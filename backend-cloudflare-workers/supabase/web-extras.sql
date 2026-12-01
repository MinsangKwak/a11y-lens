-- ─────────────────────────────────────────────────────────────────────────────
-- web-extras.sql — 공유 링크 · API 키 · 재검사 목록. web.sql 과 web-files.sql 을 적용한 뒤에 적용한다.
--
-- 앞의 두 파일과 같은 약속을 지킨다. 쓰기는 전부 함수로만 하고, 표에는 자기 줄 읽기 정책만 둔다.
-- 누구의 줄인지는 auth.uid() 로 정하고 인자로 받지 않는다.
--
-- 로그인 없이 부르는 함수가 셋 있다. web_shared 와 web_key_call 은 서버가 만든 긴 무작위 값의
-- SHA-256 만 받는다. 원래 값은 DB 에 두지 않으므로 표를 읽어도 링크나 키를 되살릴 수 없다.
-- web_share_score 는 배지용이라 줄 번호를 받고 점수 하나만 돌려준다.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 공유 링크 ───────────────────────────────────────────────────────────────
-- 만든 사람이 고른 검사 결과 한 건의 읽기 전용 사본. 무엇을 싣는지는 frontend-vanilla-js/lib/share-shape.js 가 정한다
create table public.web_shares (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  title      text not null check (length(title) between 1 and 200),
  -- 자동 검사 점수. 검사를 다 마치지 못한 결과는 비어 있다
  score      integer check (score between 0 and 100),
  report     jsonb not null check (jsonb_typeof(report) = 'object' and length(report::text) <= 60000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index web_shares_owner on public.web_shares (owner, created_at desc);

-- ── API 키 ──────────────────────────────────────────────────────────────────
create table public.web_api_keys (
  id           uuid primary key default gen_random_uuid(),
  owner        uuid not null references auth.users (id) on delete cascade,
  name         text not null check (length(name) between 1 and 60),
  -- 목록에서 키를 구별할 앞 글자. 이것만으로는 키를 쓸 수 없다
  prefix       text not null check (prefix ~ '^al_[A-Za-z0-9_-]{6}$'),
  key_hash     text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

create index web_api_keys_owner on public.web_api_keys (owner, created_at desc);

-- 키별 하루 호출 수. 하루는 주소 검사와 같이 한국 시간 자정에 바뀐다
create table public.web_api_usage (
  key_id uuid not null references public.web_api_keys (id) on delete cascade,
  day    date not null,
  calls  integer not null default 0,
  primary key (key_id, day)
);

-- ── 재검사 목록 ─────────────────────────────────────────────────────────────
-- 주마다 다시 검사하려고 골라 둔 주소. 서버가 대신 검사하지 않는다 — 때가 되면 화면이 알리고 사람이 누른다.
-- 주소 검사 기록과 같이 호스트와 경로만 둔다
create table public.web_watches (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null references auth.users (id) on delete cascade,
  host       text not null check (length(host) between 1 and 253),
  path       text not null check (length(path) between 1 and 500),
  created_at timestamptz not null default now(),
  -- 마지막으로 검사를 마친 시각과 그때의 점수, 그 앞 검사의 점수
  last_at    timestamptz,
  last_score integer check (last_score between 0 and 100),
  prev_score integer check (prev_score between 0 and 100),
  unique (owner, host, path)
);

alter table public.web_shares    enable row level security;
alter table public.web_api_keys  enable row level security;
alter table public.web_api_usage enable row level security;
alter table public.web_watches   enable row level security;

create policy own_shares on public.web_shares for select using (owner = auth.uid() and public.web_session_ok());
create policy own_api_keys on public.web_api_keys for select using (owner = auth.uid() and public.web_session_ok());
create policy own_api_usage on public.web_api_usage for select using (
  public.web_session_ok() and exists (select 1 from public.web_api_keys k where k.id = key_id and k.owner = auth.uid()));
create policy own_watches on public.web_watches for select using (owner = auth.uid() and public.web_session_ok());

revoke all on public.web_shares, public.web_api_keys, public.web_api_usage, public.web_watches from anon;
revoke insert, update, delete, truncate on public.web_shares, public.web_api_keys, public.web_api_usage, public.web_watches from authenticated;
-- 지문 칸은 주인에게도 내주지 않는다. 목록에 필요한 칸만 읽게 한다
revoke select on public.web_shares, public.web_api_keys from authenticated;
grant select (id, title, score, created_at, expires_at) on public.web_shares to authenticated;
grant select (id, name, prefix, created_at, last_used_at, revoked_at) on public.web_api_keys to authenticated;

-- ── 함수 ────────────────────────────────────────────────────────────────────

-- 공유 링크를 만든다. 기간은 1 · 7 · 30일 중 하나, 살아 있는 링크는 계정마다 5개까지다
create function public.web_share_create(p_hash text, p_title text, p_score integer, p_report jsonb, p_days integer, p_consent text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  made public.web_shares;
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  if not exists (select 1 from public.web_consents c where c.owner = me and c.version = p_consent) then
    return jsonb_build_object('ok', false, 'reason', 'consent');
  end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_days is null or p_days not in (1, 7, 30)
     or p_title is null or length(p_title) not between 1 and 200
     or p_report is null or jsonb_typeof(p_report) <> 'object' or length(p_report::text) > 60000
     or (p_score is not null and p_score not between 0 and 100) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  -- 기간이 지난 링크는 세지 않고 지운다
  delete from public.web_shares s where s.owner = me and s.expires_at <= now();
  -- 같은 계정의 동시 요청이 함께 통과하지 않게 계정 단위로 줄을 세운다
  perform pg_advisory_xact_lock(hashtextextended('web_shares:' || me::text, 0));
  if (select count(*) from public.web_shares s where s.owner = me) >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  insert into public.web_shares (owner, token_hash, title, score, report, expires_at)
  values (me, p_hash, p_title, p_score, p_report, now() + make_interval(days => p_days))
  returning * into made;
  return jsonb_build_object('ok', true, 'id', made.id, 'expiresAt', made.expires_at);
end;
$$;

-- 공유 링크를 지운다. p_id 가 없으면 전부
create function public.web_share_delete(p_id uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  gone integer;
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  delete from public.web_shares s where s.owner = me and (p_id is null or s.id = p_id);
  get diagnostics gone = row_count;
  return gone;
end;
$$;

-- 공유 링크의 내용. 로그인 없이 부른다. 없는 링크와 기간이 지난 링크는 구별하지 않고 null 이다.
-- 만든 사람이 누구인지는 돌려주지 않는다
create function public.web_shared(p_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('title', s.title, 'score', s.score, 'report', s.report, 'createdAt', s.created_at, 'expiresAt', s.expires_at)
  from public.web_shares s
  where s.token_hash = p_hash and s.expires_at > now();
$$;

-- 배지에 쓸 점수. 로그인 없이 부른다. 배지 주소는 README 에 공개되므로 링크의 값이 아니라 줄 번호로 찾고, 점수만 준다
create function public.web_share_score(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('score', s.score) from public.web_shares s where s.id = p_id and s.expires_at > now();
$$;

-- API 키를 등록한다. 키는 Worker 가 만들고 여기에는 지문만 온다. 살아 있는 키는 계정마다 2개까지다
create function public.web_key_create(p_name text, p_prefix text, p_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  made uuid;
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 60 or p_prefix is null or p_prefix !~ '^al_[A-Za-z0-9_-]{6}$'
     or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('web_api_keys:' || me::text, 0));
  if (select count(*) from public.web_api_keys k where k.owner = me and k.revoked_at is null) >= 2 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  insert into public.web_api_keys (owner, name, prefix, key_hash) values (me, btrim(p_name), p_prefix, p_hash) returning id into made;
  return jsonb_build_object('ok', true, 'id', made);
end;
$$;

-- 키를 끈다. 줄은 남겨 사용 기록을 볼 수 있게 하고, 끈 키는 다시 켜지 않는다
create function public.web_key_revoke(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  hit integer;
begin
  if auth.uid() is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  update public.web_api_keys k set revoked_at = now() where k.id = p_id and k.owner = auth.uid() and k.revoked_at is null returning 1 into hit;
  return hit is not null;
end;
$$;

-- 내 키의 목록과 오늘 호출 수
create function public.web_keys() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  return jsonb_build_object(
    'daily', 100,
    'keys', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id, 'name', k.name, 'prefix', k.prefix, 'createdAt', k.created_at, 'lastUsedAt', k.last_used_at, 'revoked', k.revoked_at is not null,
        'today', coalesce((select u.calls from public.web_api_usage u where u.key_id = k.id and u.day = public.web_today()), 0)
      ) order by k.created_at desc)
      from public.web_api_keys k where k.owner = me), '[]'::jsonb));
end;
$$;

-- 키로 한 번 부른다. 로그인 없이 부른다. 키를 확인하고, 하루 100번 안이면 한 번 세고, 요청한 자료를 돌려준다.
-- p_what: 'usage' 는 사용량만, 'scans' 는 키 주인의 주소 검사 기록(호스트 · 경로 · 시각 · 수치)을 함께 준다
create function public.web_key_call(p_hash text, p_what text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rec public.web_api_keys;
  counted integer;
  daily constant integer := 100;
begin
  select k.* into rec from public.web_api_keys k where k.key_hash = p_hash and k.revoked_at is null;
  if rec.id is null then
    return jsonb_build_object('ok', false, 'reason', 'key');
  end if;
  insert into public.web_api_usage as u (key_id, day, calls) values (rec.id, public.web_today(), 1)
  on conflict (key_id, day) do update set calls = u.calls + 1 where u.calls < daily
  returning u.calls into counted;
  if counted is null then
    return jsonb_build_object('ok', false, 'reason', 'quota', 'daily', daily);
  end if;
  update public.web_api_keys k set last_used_at = now() where k.id = rec.id;
  -- 지난 날의 호출 수는 일주일만 둔다
  delete from public.web_api_usage u where u.key_id = rec.id and u.day < public.web_today() - 7;
  return jsonb_build_object('ok', true, 'used', counted, 'daily', daily)
    || case when p_what = 'scans' then jsonb_build_object('scans', coalesce((
         select jsonb_agg(jsonb_build_object('host', s.host, 'path', s.path, 'at', s.at, 'summary', s.summary) order by s.at desc)
         from (select * from public.web_url_scans x where x.owner = rec.owner order by x.at desc limit 30) s), '[]'::jsonb))
       else '{}'::jsonb end;
end;
$$;

-- 재검사 목록에 주소를 더한다. 계정마다 3개까지다
create function public.web_watch_add(p_host text, p_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  made uuid;
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  if p_host is null or length(p_host) not between 1 and 253 or p_path is null or length(p_path) not between 1 and 500 or left(p_path, 1) <> '/' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('web_watches:' || me::text, 0));
  select w.id into made from public.web_watches w where w.owner = me and w.host = p_host and w.path = p_path;
  if made is not null then
    return jsonb_build_object('ok', true, 'id', made);
  end if;
  if (select count(*) from public.web_watches w where w.owner = me) >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  -- 이미 검사한 기록이 있으면 그 점수에서 시작한다
  insert into public.web_watches (owner, host, path, last_at, last_score)
  select me, p_host, p_path, s.at, case when (s.summary->>'score') ~ '^\d{1,3}$' and (s.summary->>'score')::integer <= 100 then (s.summary->>'score')::integer end
  from (select 1) one
  left join lateral (select x.at, x.summary from public.web_url_scans x where x.owner = me and x.host = p_host and x.path = p_path and x.summary is not null order by x.at desc limit 1) s on true
  returning id into made;
  return jsonb_build_object('ok', true, 'id', made);
end;
$$;

create function public.web_watch_remove(p_id uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  gone integer;
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  delete from public.web_watches w where w.owner = me and (p_id is null or w.id = p_id);
  get diagnostics gone = row_count;
  return gone;
end;
$$;

-- 방금 마친 주소 검사를 재검사 목록에 반영한다. 점수는 인자로 받지 않고 그 검사에 남은 수치에서 읽는다.
-- 목록에 있는 주소였으면 앞 점수와 이번 점수를 돌려주고, 아니면 null 이다
create function public.web_watch_record(p_scan uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  scan public.web_url_scans;
  score integer;
  before integer;
  hit uuid;
begin
  if auth.uid() is null or not public.web_session_ok() then
    return null;
  end if;
  select s.* into scan from public.web_url_scans s where s.id = p_scan and s.owner = auth.uid() and s.summary is not null;
  if scan.id is null then
    return null;
  end if;
  if (scan.summary->>'score') ~ '^\d{1,3}$' and (scan.summary->>'score')::integer <= 100 then
    score := (scan.summary->>'score')::integer;
  end if;
  select w.id, w.last_score into hit, before from public.web_watches w where w.owner = scan.owner and w.host = scan.host and w.path = scan.path for update;
  if hit is null then
    return null;
  end if;
  -- 같은 검사를 두 번 반영하지 않는다
  update public.web_watches w set prev_score = w.last_score, last_score = score, last_at = scan.at where w.id = hit and (w.last_at is null or w.last_at < scan.at);
  if not found then
    return null;
  end if;
  return jsonb_build_object('previous', before, 'score', score);
end;
$$;

revoke execute on function
  public.web_share_create(text, text, integer, jsonb, integer, text), public.web_share_delete(uuid), public.web_shared(text), public.web_share_score(uuid),
  public.web_key_create(text, text, text), public.web_key_revoke(uuid), public.web_keys(), public.web_key_call(text, text),
  public.web_watch_add(text, text), public.web_watch_remove(uuid), public.web_watch_record(uuid)
from public, anon;
grant execute on function
  public.web_share_create(text, text, integer, jsonb, integer, text), public.web_share_delete(uuid),
  public.web_key_create(text, text, text), public.web_key_revoke(uuid), public.web_keys(),
  public.web_watch_add(text, text), public.web_watch_remove(uuid), public.web_watch_record(uuid)
to authenticated;
-- 이 셋만 로그인 없이 부른다. 링크와 키는 긴 무작위 값의 지문으로만 찾고, 줄 번호로 찾는 길은 점수만 준다
grant execute on function public.web_shared(text), public.web_share_score(uuid), public.web_key_call(text, text) to anon, authenticated;

-- ── 보관 기간 ───────────────────────────────────────────────────────────────
-- 기간이 지난 공유 링크는 열리지 않지만, 만든 사람이 다시 오지 않으면 줄이 남는다.
-- web.sql 끝의 web-retention 작업을 쓰고 있다면 그 작업에 아래 한 줄을 더한다(project/docs/DEPLOY.md)
--
--   delete from public.web_shares s where s.expires_at <= now();
