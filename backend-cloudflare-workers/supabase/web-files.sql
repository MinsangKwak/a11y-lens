-- ─────────────────────────────────────────────────────────────────────────────
-- web-files.sql — 웹 체험판의 파일 · ZIP 검사 기록과 원본. web.sql 뒤에 한 번 실행한다.
--
-- 원본을 Supabase Storage 가 아니라 이 표의 bytea 에 둔다. Storage 의 파일은 SQL 로 지울 수 없어
-- 보관 기간 뒤 삭제에 서버 비밀(service_role)이 필요해진다. 표에 두면 한도 · 격리 · 기한 삭제 · 계정 삭제가
-- web.sql 과 같은 방식(RLS, 함수, pg_cron, cascade)으로 닫히고 비밀이 하나도 필요 없다(작업 지침).
-- 대가는 용량이다 — 무료 DB 는 500MB 라 파일 한 개와 계정 한 곳의 한도를 작게 잡았다.
--
-- 서버는 원본을 풀지도 해석하지도 실행하지도 않는다. 받은 바이트를 그대로 두었다가 본인에게만 돌려준다.
-- ZIP 을 푸는 곳은 브라우저뿐이고 그 한도는 frontend-vanilla-js/lib/limits.js 에 있다.
-- ─────────────────────────────────────────────────────────────────────────────

-- 요금제별 저장 한도. file_bytes 는 원본 한 개, storage_bytes 는 계정이 쌓아 둘 수 있는 합계다.
-- 화면이 보여 주는 숫자(backend-cloudflare-workers/lib/plans.js 의 FILES)와 같아야 한다
alter table public.web_plans
  add column file_bytes    bigint not null default 5000000  check (file_bytes >= 0),
  add column storage_bytes bigint not null default 20000000 check (storage_bytes >= 0);

-- 하루에 남긴 파일 기록의 수. 기록의 줄 수로 세면 안 된다 — 보관 개수(30)로 잘려 50 에 닿지 못하고,
-- 지우면 다시 0 이 된다. 주소 검사 횟수와 같은 표에 따로 센다
alter table public.web_usage add column files integer not null default 0;

-- 파일 검사 한 건. 요약(이름 · 크기 · 화면 수 · 결과 수치)은 항상 남고, 원본은 한도 안일 때만 남는다
create table public.web_file_scans (
  id      uuid primary key default gen_random_uuid(),
  owner   uuid not null references auth.users (id) on delete cascade,
  kind    text not null check (kind in ('zip', 'html')),
  -- 파일 이름만 받는다. 경로는 Worker 가 떼고 보낸다
  name    text not null check (length(name) between 1 and 120),
  -- 원본의 크기. 원본을 두지 않는 줄에도 적는다
  bytes   bigint not null check (bytes > 0),
  pages   integer not null default 1 check (pages between 0 and 1000),
  at      timestamptz not null default now(),
  summary jsonb,
  -- 원본을 두기로 한 줄인가. 한도를 넘으면 요약만 남기고 false 다
  keep    boolean not null default false,
  -- 조각을 다 받아 크기와 형식을 확인했는가. 확인 전의 원본은 내려 주지 않는다
  sealed  boolean not null default false,
  chunks  integer not null default 0,
  source  bytea
);

create index web_file_scans_recent on public.web_file_scans (owner, at desc);

alter table public.web_file_scans enable row level security;
-- 본인의, 지금 로그인으로만 읽는다. 쓰기 정책은 두지 않는다 — 쓰기는 아래 함수로만 한다
create policy own_file_scans on public.web_file_scans for select using (owner = auth.uid() and public.web_session_ok());
revoke insert, update, delete, truncate on public.web_file_scans from anon, authenticated;

-- ── 함수 ────────────────────────────────────────────────────────────────────

-- 계정이 원본으로 쓰고 있는 용량. 받는 중인 것도 센다 — 세지 않으면 동시에 여러 개를 시작해 한도를 넘긴다
create function public.web_file_used(p_owner uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(f.bytes), 0)::bigint from public.web_file_scans f where f.owner = p_owner and f.keep;
$$;

create function public.web_file_status(p_consent text) returns jsonb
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
    'consent', exists (select 1 from public.web_consents c where c.owner = me and c.version = p_consent),
    'usedBytes', public.web_file_used(me),
    'storageBytes', lim.storage_bytes,
    'fileBytes', lim.file_bytes,
    'count', (select count(*) from public.web_file_scans f where f.owner = me),
    'countLimit', lim.stored_scans,
    'retentionDays', lim.retention_days
  );
end;
$$;

-- 파일 검사 한 건을 남긴다. 요약은 여기서 남고, 원본을 둘 수 있는지도 여기서 정한다.
-- 확인과 자리 잡기를 한 트랜잭션에서 한다 — 나누면 동시에 보낸 요청들이 모두 한도 확인을 통과한다
create function public.web_begin_file(p_kind text, p_name text, p_bytes bigint, p_pages integer, p_summary jsonb, p_consent text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  lim public.web_plans;
  made uuid;
  store boolean := true;
  why text := null;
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
  if p_kind is null or p_kind not in ('zip', 'html')
    or p_name is null or length(p_name) not between 1 and 120
    or p_bytes is null or p_bytes < 1 or p_bytes > 100000000
    or p_pages is null or p_pages not between 0 and 1000
    or p_summary is null or jsonb_typeof(p_summary) <> 'object' or length(p_summary::text) > 400 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  lim := public.web_plan_of(me);

  -- 같은 계정의 줄을 차례로 다루게 잠근다. 한도 확인과 넣기 사이에 다른 요청이 끼어들지 못한다
  perform pg_advisory_xact_lock(hashtextextended(me::text, 7));

  -- 보관 기간이 지난 것과 받다 만 원본을 먼저 치운다. 받다 만 것이 자리를 차지한 채 남지 않게 한다
  delete from public.web_file_scans f where f.owner = me and f.at < now() - make_interval(days => lim.retention_days);
  update public.web_file_scans f set keep = false, source = null, chunks = 0
  where f.owner = me and f.keep and not f.sealed and f.at < now() - interval '10 minutes';

  -- 하루에 남길 수 있는 건수. 한 건이 작아도 끝없이 넣고 지우면 쓰기와 전송량을 계속 쓴다
  insert into public.web_usage as u (owner, day, files) values (me, public.web_today(), 1)
  on conflict (owner, day) do update set files = u.files + 1 where u.files < 50;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'rate');
  end if;

  -- 전체 합계는 계정을 가리지 않고 차례로 본다. 계정별 잠금만으로는 서로 다른 계정이 같은 합계를 읽고 함께 넘긴다
  perform pg_advisory_xact_lock(hashtextextended('web-files-total', 7));

  if p_bytes > lim.file_bytes then
    store := false; why := 'size';
  elsif public.web_file_used(me) + p_bytes > lim.storage_bytes then
    store := false; why := 'storage';
  -- 무료 DB 전체가 차는 것을 막는 마지막 선. 넘으면 요약만 받는다
  elsif (select coalesce(sum(f.bytes), 0) from public.web_file_scans f where f.keep) + p_bytes > 300000000 then
    store := false; why := 'full';
  end if;

  insert into public.web_file_scans (owner, kind, name, bytes, pages, summary, keep)
  values (me, p_kind, p_name, p_bytes, p_pages, p_summary, store) returning id into made;

  -- 보관 개수를 넘긴 오래된 기록을 원본과 함께 지운다
  delete from public.web_file_scans f
  where f.owner = me
    and f.id in (select o.id from public.web_file_scans o where o.owner = me order by o.at desc, o.id offset lim.stored_scans);

  return jsonb_build_object('ok', true, 'id', made, 'store', store, 'why', why, 'status', public.web_file_status(p_consent));
end;
$$;

-- 원본을 조각으로 받는다. 순서대로만, 처음에 밝힌 크기까지만 받는다.
-- 조각으로 나눈 이유: 한 요청의 크기를 작게 두면 중간 서버들의 본문 한도와 Worker 의 CPU 한도에 걸리지 않는다
create function public.web_put_chunk(p_id uuid, p_seq integer, p_data text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  piece bytea;
  hit integer;
begin
  if p_data is null or length(p_data) > 400000 then
    return false;
  end if;
  begin
    piece := decode(p_data, 'base64');
  exception when others then
    return false;
  end;
  if octet_length(piece) = 0 then
    return false;
  end if;
  update public.web_file_scans f
  set source = coalesce(f.source, ''::bytea) || piece, chunks = f.chunks + 1
  where f.id = p_id and f.owner = auth.uid() and public.web_session_ok()
    and f.keep and not f.sealed and f.chunks = p_seq
    and f.at > now() - interval '10 minutes'
    and coalesce(octet_length(f.source), 0) + octet_length(piece) <= f.bytes
  returning 1 into hit;
  return hit is not null;
end;
$$;

-- 다 받은 원본을 확인하고 닫는다. 크기가 처음에 밝힌 것과 같고, 내용이 밝힌 형식이어야 한다.
-- 이름의 확장자가 아니라 내용을 본다. 맞지 않으면 원본을 버리고 요약만 남긴다
create function public.web_seal_file(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  f public.web_file_scans;
  head bytea;
  good boolean;
begin
  select * into f from public.web_file_scans x
  where x.id = p_id and x.owner = auth.uid() and x.keep and not x.sealed for update;
  if f.id is null or not public.web_session_ok() then
    return false;
  end if;
  head := substring(f.source from 1 for 4);
  if f.kind = 'zip' then
    -- ZIP 은 PK 머리로 시작하고, 끝의 목록 표시(PK 05 06)가 마지막 64KB 안에 있다
    good := head in ('\x504b0304'::bytea, '\x504b0506'::bytea)
      and position('\x504b0506'::bytea in substring(f.source from greatest(1, octet_length(f.source) - 65557))) > 0;
  else
    -- HTML 은 글자다. 0 바이트가 없어야 하고, 실행 파일 · 압축 · PDF 의 머리로 시작하지 않아야 한다
    good := position('\x00'::bytea in f.source) = 0
      and substring(head from 1 for 2) not in ('\x504b'::bytea, '\x4d5a'::bytea)
      and head not in ('\x7f454c46'::bytea, '\x25504446'::bytea);
  end if;
  if coalesce(octet_length(f.source), 0) <> f.bytes or not coalesce(good, false) then
    update public.web_file_scans x set keep = false, source = null, chunks = 0 where x.id = p_id;
    return false;
  end if;
  update public.web_file_scans x set sealed = true where x.id = p_id;
  return true;
end;
$$;

-- 원본을 조각으로 돌려준다. 본인의, 확인을 마친 원본만
create function public.web_file_chunk(p_id uuid, p_seq integer, p_size integer) returns text
language sql stable security definer set search_path = '' as $$
  select translate(encode(substring(f.source from least(greatest(p_seq, 0), 5000) * least(greatest(p_size, 1), 300000) + 1 for least(greatest(p_size, 1), 300000)), 'base64'), E'\n', '')
  from public.web_file_scans f
  where f.id = p_id and f.owner = auth.uid() and public.web_session_ok() and f.keep and f.sealed;
$$;

-- 파일 기록을 지운다. p_id 가 없으면 전부. 원본도 함께 사라진다
create function public.web_delete_files(p_id uuid default null) returns integer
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
  delete from public.web_file_scans f where f.owner = me and (p_id is null or f.id = p_id);
  get diagnostics gone = row_count;
  return gone;
end;
$$;

revoke execute on function
  public.web_file_used(uuid), public.web_file_status(text),
  public.web_begin_file(text, text, bigint, integer, jsonb, text), public.web_put_chunk(uuid, integer, text),
  public.web_seal_file(uuid), public.web_file_chunk(uuid, integer, integer), public.web_delete_files(uuid)
from public, anon;
grant execute on function
  public.web_file_status(text),
  public.web_begin_file(text, text, bigint, integer, jsonb, text), public.web_put_chunk(uuid, integer, text),
  public.web_seal_file(uuid), public.web_file_chunk(uuid, integer, integer), public.web_delete_files(uuid)
to authenticated;

-- ── 보관 기간 ───────────────────────────────────────────────────────────────
-- 위의 정리는 그 계정이 다시 파일을 남길 때만 돈다. 오지 않는 계정의 원본도 기간이 지나면 지워야
-- 동의 창에 적은 "보관 기간 뒤 삭제" 가 참이 된다. pg_cron 이 켜져 있어야 한다. 아래를 실행한다
--
--   select cron.schedule('web-file-retention', '27 18 * * *', $job$
--     delete from public.web_file_scans f
--     using public.web_plans p
--     where p.plan = coalesce((select e.plan from public.web_entitlements e where e.owner = f.owner), 'free')
--       and f.at < now() - make_interval(days => p.retention_days);
--     update public.web_file_scans f set keep = false, source = null, chunks = 0
--     where f.keep and not f.sealed and f.at < now() - interval '1 hour';
--   $job$);
