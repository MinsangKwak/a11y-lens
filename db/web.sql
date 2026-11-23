-- ─────────────────────────────────────────────────────────────────────────────
-- web.sql — 웹 체험판의 계정별 주소 검사 기록 · 사용량 · 동의. Supabase(Postgres) 기준.
-- schema.sql(데스크톱의 검사 이력) 뒤에 한 번 실행한다. 계정(auth.users)은 데스크톱과 같이 쓴다.
--
-- 통제를 Worker 의 if 문에 두지 않는다. Worker 는 로그인한 사람의 토큰으로만 부르고,
-- 한도와 격리는 여기서 판단한다 — 토큰을 꺼내 직접 불러도 같은 한도에 걸린다.
--
-- 쓰기는 전부 함수로만 한다. 표에는 읽기 정책만 두어, 사용량을 스스로 되돌리거나
-- 남의 줄을 만드는 길을 없앤다.
-- ─────────────────────────────────────────────────────────────────────────────

-- 요금제의 한도. 화면이 보여 주는 숫자(worker/lib/plans.js)와 같아야 한다
create table public.web_plans (
  plan           text primary key,
  daily_scans    integer not null check (daily_scans >= 0),
  stored_scans   integer not null check (stored_scans >= 0),
  retention_days integer not null check (retention_days > 0)
);

insert into public.web_plans (plan, daily_scans, stored_scans, retention_days) values ('free', 5, 30, 30);

-- 계정의 요금제와 추가 검사권. 줄이 없으면 무료다.
-- 결제를 붙이면 결제 확인을 받은 서버만 이 표를 쓴다. 로그인한 사람은 읽기만 한다
create table public.web_entitlements (
  owner       uuid primary key references auth.users (id) on delete cascade,
  plan        text not null default 'free' references public.web_plans (plan),
  -- 하루 한도를 다 쓴 뒤에 한 번씩 줄어드는 추가 횟수
  bonus_scans integer not null default 0 check (bonus_scans >= 0),
  updated_at  timestamptz not null default now()
);

-- 서버 저장에 동의한 기록. 동의문이 바뀌면 판(version)이 올라가고 다시 묻는다
create table public.web_consents (
  owner     uuid not null references auth.users (id) on delete cascade,
  version   text not null,
  agreed_at timestamptz not null default now(),
  primary key (owner, version)
);

-- 하루 사용량. 기록을 지워도 줄지 않게 기록과 따로 센다
create table public.web_usage (
  owner uuid not null references auth.users (id) on delete cascade,
  day   date not null,
  scans integer not null default 0,
  primary key (owner, day)
);

-- 주소 검사 한 건. 받아 온 문서와 화면은 남기지 않는다 — 어디를 언제 검사했고 몇 건이 걸렸는지만 둔다
create table public.web_url_scans (
  id      uuid primary key default gen_random_uuid(),
  owner   uuid not null references auth.users (id) on delete cascade,
  host    text not null check (length(host) <= 253),
  -- 물음표 뒤(검색어 · 토큰)는 받지 않는다. Worker 가 떼고 보낸다
  path    text not null check (length(path) <= 500),
  at      timestamptz not null default now(),
  -- 이 검사에 딸려 받아 간 스타일시트 수
  assets  integer not null default 0,
  -- 브라우저가 잰 결과의 수치. 검사를 마치기 전에는 비어 있다
  summary jsonb
);

create index web_url_scans_recent on public.web_url_scans (owner, at desc);

-- 계정에서 지금 쓸 수 있는 로그인 하나. 한 계정을 여러 사람이 돌려 쓰지 못하게, 새로 로그인하면 이 줄이 바뀌고
-- 앞선 로그인은 아래 함수와 정책에서 막힌다. Supabase 의 "사용자당 세션 하나" 설정은 유료라 여기서 한다
create table public.web_sessions (
  owner      uuid primary key references auth.users (id) on delete cascade,
  session_id uuid not null,
  since      timestamptz not null default now()
);

alter table public.web_plans        enable row level security;
alter table public.web_entitlements enable row level security;
alter table public.web_consents     enable row level security;
alter table public.web_usage        enable row level security;
alter table public.web_url_scans    enable row level security;
alter table public.web_sessions     enable row level security;

-- 한도표는 누구나 읽는다. 나머지는 자기 줄만 읽는다. 쓰기 정책은 두지 않는다
create policy read_plans on public.web_plans for select using (true);
-- 토큰의 세션 번호. 갱신해도 같은 로그인이면 그대로다
create function public.web_session_id() returns uuid
language sql stable set search_path = '' as $$
  select nullif(auth.jwt() ->> 'session_id', '')::uuid;
$$;

-- 이 토큰이 계정의 지금 로그인인가. 줄이 없는 계정(한 번도 웹에 로그인하지 않음)도 아니다
create function public.web_session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.web_sessions w where w.owner = auth.uid() and w.session_id = public.web_session_id());
$$;

-- 밀려난 로그인은 읽기도 막는다. 토큰이 만료될 때까지 기록을 볼 수 있으면 끊은 것이 아니다
create policy own_entitlements on public.web_entitlements for select using (owner = auth.uid() and public.web_session_ok());
create policy own_consents on public.web_consents for select using (owner = auth.uid() and public.web_session_ok());
create policy own_usage on public.web_usage for select using (owner = auth.uid() and public.web_session_ok());
create policy own_url_scans on public.web_url_scans for select using (owner = auth.uid() and public.web_session_ok());
create policy own_sessions on public.web_sessions for select using (owner = auth.uid());

-- Supabase 는 public 의 표에 기본으로 모든 권한을 준다. 정책이 없어 막히긴 하지만 권한 자체도 거둔다
revoke insert, update, delete, truncate on public.web_plans, public.web_entitlements, public.web_consents, public.web_usage, public.web_url_scans, public.web_sessions from anon, authenticated;

-- ── 함수 ────────────────────────────────────────────────────────────────────
-- security definer 로 표를 쓰되, 누구의 줄인지는 항상 auth.uid() 로 정한다. 인자로 받지 않는다.
-- search_path 를 비워 같은 이름의 다른 객체가 끼어들지 못하게 한다

-- 지금 계정의 요금제 한도. 줄이 없으면 무료
create function public.web_plan_of(p_owner uuid) returns public.web_plans
language sql stable security definer set search_path = '' as $$
  select p.* from public.web_plans p
  where p.plan = coalesce((select e.plan from public.web_entitlements e where e.owner = p_owner), 'free');
$$;

-- 하루는 한국 시간 자정에 바뀐다
create function public.web_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Seoul')::date;
$$;

-- 방금 한 로그인을 계정의 지금 로그인으로 삼는다. 로그인 직후 Worker 가 한 번 부른다.
-- 더 늦게 만들어진 세션만 자리를 가져간다 — 밀려난 쪽이 이 함수를 직접 불러 자리를 되찾지 못하게 한다
create function public.web_claim_session() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  sid uuid := public.web_session_id();
  born timestamptz;
begin
  if me is null or sid is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  select s.created_at into born from auth.sessions s where s.id = sid and s.user_id = me;
  if born is null then
    return false;
  end if;
  insert into public.web_sessions as w (owner, session_id) values (me, sid)
  on conflict (owner) do update set session_id = excluded.session_id, since = now()
  where w.session_id <> excluded.session_id
    and born > coalesce((select o.created_at from auth.sessions o where o.id = w.session_id), '-infinity'::timestamptz);
  return public.web_session_ok();
end;
$$;

create function public.web_status(p_consent text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  lim public.web_plans;
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  lim := public.web_plan_of(me);
  return jsonb_build_object(
    'plan', lim.plan,
    'daily', lim.daily_scans,
    'used', coalesce((select u.scans from public.web_usage u where u.owner = me and u.day = public.web_today()), 0),
    'bonus', coalesce((select e.bonus_scans from public.web_entitlements e where e.owner = me), 0),
    'stored', (select count(*) from public.web_url_scans s where s.owner = me),
    'storedLimit', lim.stored_scans,
    'retentionDays', lim.retention_days,
    'consent', exists (select 1 from public.web_consents c where c.owner = me and c.version = p_consent)
  );
end;
$$;

create function public.web_agree(p_version text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  if p_version is null or length(p_version) > 40 then
    return false;
  end if;
  insert into public.web_consents (owner, version) values (me, p_version) on conflict do nothing;
  return true;
end;
$$;

-- 검사 한 건을 시작한다. 한도 확인 · 차감 · 기록 · 묵은 기록 정리를 한 트랜잭션에서 한다.
-- 확인과 차감을 나누면 동시에 보낸 요청들이 모두 확인을 통과한다
create function public.web_begin_scan(p_host text, p_path text, p_consent text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  lim public.web_plans;
  counted integer;
  scan uuid;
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
  lim := public.web_plan_of(me);

  -- 한도 안일 때만 올린다. 조건이 맞지 않으면 아무 줄도 돌려주지 않는다
  insert into public.web_usage as u (owner, day, scans) values (me, public.web_today(), 1)
  on conflict (owner, day) do update set scans = u.scans + 1 where u.scans < lim.daily_scans
  returning u.scans into counted;
  if counted is null or counted > lim.daily_scans then
    -- 하루 한도를 다 썼으면 추가 검사권에서 한 번 뺀다. 한도가 0 인 요금제의 첫 줄도 여기로 온다
    if counted is not null then
      update public.web_usage u set scans = lim.daily_scans where u.owner = me and u.day = public.web_today();
    end if;
    update public.web_entitlements e set bonus_scans = e.bonus_scans - 1, updated_at = now()
    where e.owner = me and e.bonus_scans > 0
    returning 1 into counted;
    if counted is null then
      return jsonb_build_object('ok', false, 'reason', 'quota');
    end if;
  end if;

  insert into public.web_url_scans (owner, host, path) values (me, left(p_host, 253), left(p_path, 500)) returning id into scan;

  -- 보관 기간이 지났거나 보관 개수를 넘긴 오래된 기록을 지운다
  delete from public.web_url_scans s
  where s.owner = me
    and (s.at < now() - make_interval(days => lim.retention_days)
      or s.id in (select o.id from public.web_url_scans o where o.owner = me order by o.at desc, o.id offset lim.stored_scans));

  return jsonb_build_object('ok', true, 'id', scan, 'status', public.web_status(p_consent));
end;
$$;

-- 방금 시작한 검사에 딸린 스타일시트를 한 장 센다. 개수와 시간에 끝이 있어야 한다
create function public.web_use_asset(p_scan uuid, p_max integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  hit integer;
begin
  update public.web_url_scans s set assets = s.assets + 1
  where s.id = p_scan and s.owner = auth.uid() and public.web_session_ok() and s.assets < least(p_max, 20) and s.at > now() - interval '5 minutes'
  returning 1 into hit;
  return hit is not null;
end;
$$;

-- 브라우저가 잰 결과의 수치를 남긴다. 한 번만 쓸 수 있고, 수치 말고 다른 것이 실려 오지 못하게 크기를 막는다
create function public.web_finish_scan(p_scan uuid, p_summary jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  hit integer;
begin
  if p_summary is null or jsonb_typeof(p_summary) <> 'object' or length(p_summary::text) > 400 then
    return false;
  end if;
  update public.web_url_scans s set summary = p_summary
  where s.id = p_scan and s.owner = auth.uid() and public.web_session_ok() and s.summary is null
  returning 1 into hit;
  return hit is not null;
end;
$$;

-- 기록을 지운다. p_id 가 없으면 전부. 지워도 오늘 쓴 횟수는 돌아오지 않는다
create function public.web_delete_scans(p_id uuid default null) returns integer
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
  delete from public.web_url_scans s where s.owner = me and (p_id is null or s.id = p_id);
  get diagnostics gone = row_count;
  return gone;
end;
$$;

-- 계정을 지운다. auth.users 를 지우면 이 파일의 표와 schema.sql 의 표(데스크톱 이력)가 함께 지워진다
create function public.web_delete_account() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'login required' using errcode = '28000';
  end if;
  if not public.web_session_ok() then
    raise exception 'session displaced' using errcode = '28000';
  end if;
  delete from auth.users where id = me;
  return true;
end;
$$;

-- 함수는 기본으로 누구나 부를 수 있다. 로그인한 사람에게만 연다
revoke execute on function
  public.web_plan_of(uuid), public.web_today(), public.web_status(text), public.web_agree(text),
  public.web_begin_scan(text, text, text), public.web_use_asset(uuid, integer), public.web_finish_scan(uuid, jsonb),
  public.web_delete_scans(uuid), public.web_delete_account(),
  public.web_session_id(), public.web_session_ok(), public.web_claim_session()
from public, anon;
grant execute on function
  public.web_today(), public.web_status(text), public.web_agree(text),
  public.web_begin_scan(text, text, text), public.web_use_asset(uuid, integer), public.web_finish_scan(uuid, jsonb),
  public.web_delete_scans(uuid), public.web_delete_account(),
  public.web_session_id(), public.web_session_ok(), public.web_claim_session()
to authenticated;

-- ── 보관 기간 ───────────────────────────────────────────────────────────────
-- 위의 정리는 그 계정이 다시 검사할 때만 돈다. 오지 않는 계정의 기록도 기간이 지나면 지워야
-- 동의 창에 적은 "보관 기간 뒤 삭제" 가 참이 된다. pg_cron 을 켠 뒤(Database → Extensions) 아래를 실행한다
--
--   select cron.schedule('web-retention', '17 18 * * *', $job$
--     delete from public.web_url_scans s
--     using public.web_plans p
--     where p.plan = coalesce((select e.plan from public.web_entitlements e where e.owner = s.owner), 'free')
--       and s.at < now() - make_interval(days => p.retention_days);
--     delete from public.web_usage u where u.day < (now() at time zone 'Asia/Seoul')::date - 7;
--   $job$);
