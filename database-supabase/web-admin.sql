-- ─────────────────────────────────────────────────────────────────────────────
-- web-admin.sql — 방문 집계와 운영자 화면(/admin/). web.sql, web-files.sql 다음에 적용한다.
--
-- 방문 집계에는 사람을 가리키는 값이 없다. 날짜 · 화면 경로 · 유입 표시별 횟수만 센다.
-- IP, 쿠키, 브라우저 정보, 계정은 받지도 남기지도 않는다.
--
-- 운영자 화면은 집계 수치만 본다. 이메일 · 검사한 주소 · 원본은 이 함수로 나가지 않는다.
-- ─────────────────────────────────────────────────────────────────────────────

-- 날짜 · 경로 · 유입 표시별 조회 수
create table public.web_visits (
  day    date not null,
  path   text not null check (length(path) <= 26),
  -- direct(바로 열기) · internal(사이트 안 이동) · ref:호스트(다른 사이트의 링크) · 주소의 from 값
  source text not null check (length(source) <= 80),
  hits   integer not null default 0 check (hits >= 0),
  primary key (day, path, source)
);

-- 날짜별 검사 건수. 검사 기록은 30일 뒤 지워지므로 추이를 보려면 건수만 따로 남긴다. 누구의 검사인지는 남기지 않는다
create table public.web_daily_counts (
  day  date not null,
  kind text not null check (kind in ('url', 'file')),
  hits integer not null default 0 check (hits >= 0),
  primary key (day, kind)
);

-- 운영자 계정. 줄을 넣고 빼는 일은 SQL 편집기에서만 한다
create table public.web_admins (
  owner uuid primary key references auth.users (id) on delete cascade
);

alter table public.web_visits enable row level security;
alter table public.web_daily_counts enable row level security;
alter table public.web_admins enable row level security;
-- 정책을 두지 않는다. 세 표는 아래 함수로만 읽고 쓴다
revoke all on public.web_visits, public.web_daily_counts, public.web_admins from anon, authenticated;

-- 검사 기록이 한 줄 생길 때마다 그날의 건수를 올린다. 기존 함수(web_begin_scan · web_begin_file)는 고치지 않는다
create function public.web_count_scan() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.web_daily_counts as c (day, kind, hits) values (public.web_today(), tg_argv[0], 1)
  on conflict (day, kind) do update set hits = c.hits + 1;
  return null;
end;
$$;
create trigger count_url_scan after insert on public.web_url_scans for each row execute function public.web_count_scan('url');
create trigger count_file_scan after insert on public.web_file_scans for each row execute function public.web_count_scan('file');

-- 화면 조회 한 번을 센다. 로그인하지 않은 방문도 세야 하므로 누구나 부를 수 있다.
-- 그래서 받는 값을 좁힌다 — 경로는 한 단계 화면 주소만, 유입 표시는 짧은 영문 · 숫자만.
-- 하루에 생기는 줄 수에도 끝을 둔다. 값을 바꿔 가며 불러 표를 불리는 길을 막는다
create function public.web_count_visit(p_path text, p_source text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  today date := public.web_today();
begin
  if p_path is null or p_path !~ '^/([a-z0-9-]{1,24}/)?$' then
    return;
  end if;
  if p_source is null or p_source !~ '^[a-z0-9.:-]{1,80}$' then
    return;
  end if;
  update public.web_visits v set hits = v.hits + 1 where v.day = today and v.path = p_path and v.source = p_source;
  if found then
    return;
  end if;
  if (select count(*) from public.web_visits v where v.day = today) >= 400 then
    return;
  end if;
  insert into public.web_visits as v (day, path, source, hits) values (today, p_path, p_source, 1)
  on conflict (day, path, source) do update set hits = v.hits + 1;
end;
$$;

-- 운영자인가. 지금 로그인이 밀려나지 않았고 web_admins 에 줄이 있어야 한다
create function public.web_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and public.web_session_ok() and exists (select 1 from public.web_admins a where a.owner = auth.uid());
$$;

-- 운영 수치. 운영자가 아니면 null 을 돌려준다 — 서버는 없는 화면처럼 답한다
create function public.web_admin_stats(p_days integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  today date := public.web_today();
  span  integer := least(greatest(coalesce(p_days, 91), 1), 400);
  since date;
  jobs  jsonb := '[]'::jsonb;
begin
  if not public.web_is_admin() then
    return null;
  end if;
  since := today - (span - 1);

  -- 보관 작업의 마지막 실행. pg_cron 을 켜지 않은 DB 에서는 빈 목록이다
  if to_regclass('cron.job_run_details') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'active', j.active, 'last', r.end_time, 'status', r.status) order by j.jobname), '[]'::jsonb)
      from cron.job j
      left join lateral (select d.end_time, d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1) r on true
      where j.jobname like 'web-%'
    $q$ into jobs;
  end if;

  return jsonb_build_object(
    'today', today,
    'days', span,
    'accounts', (select count(*) from auth.users),
    'accountsNew', (select count(*) from auth.users u where (u.created_at at time zone 'Asia/Seoul')::date >= since),
    'urlScans', (select count(*) from public.web_url_scans),
    'fileScans', (select count(*) from public.web_file_scans),
    'scansWeek', (select coalesce(sum(u.scans), 0) from public.web_usage u where u.day > today - 7),
    'storedBytes', (select coalesce(sum(f.bytes), 0) from public.web_file_scans f where f.keep),
    'views', (select coalesce(sum(v.hits), 0) from public.web_visits v where v.day >= since),
    'entries', (select coalesce(sum(v.hits), 0) from public.web_visits v where v.day >= since and v.source <> 'internal'),
    'byDay', (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'views', d.views, 'entries', d.entries) order by d.day), '[]'::jsonb)
      from (
        select g::date as day,
          coalesce((select sum(v.hits) from public.web_visits v where v.day = g::date), 0) as views,
          coalesce((select sum(v.hits) from public.web_visits v where v.day = g::date and v.source <> 'internal'), 0) as entries
        from generate_series(since::timestamp, today::timestamp, interval '1 day') g
      ) d
    ),
    -- 주 단위 추이. 한 주는 월요일에 시작한다. 가입 · 검사 건수를 같은 줄에 두어 유입 대비 전환을 본다
    'byWeek', (
      select coalesce(jsonb_agg(jsonb_build_object('week', w.week, 'views', w.views, 'entries', w.entries, 'signups', w.signups, 'scans', w.scans, 'files', w.files) order by w.week), '[]'::jsonb)
      from (
        select g::date as week,
          coalesce((select sum(v.hits) from public.web_visits v where v.day >= greatest(g::date, since) and v.day < g::date + 7), 0) as views,
          coalesce((select sum(v.hits) from public.web_visits v where v.day >= greatest(g::date, since) and v.day < g::date + 7 and v.source <> 'internal'), 0) as entries,
          (select count(*) from auth.users u where (u.created_at at time zone 'Asia/Seoul')::date >= greatest(g::date, since) and (u.created_at at time zone 'Asia/Seoul')::date < g::date + 7) as signups,
          coalesce((select sum(c.hits) from public.web_daily_counts c where c.kind = 'url' and c.day >= greatest(g::date, since) and c.day < g::date + 7), 0) as scans,
          coalesce((select sum(c.hits) from public.web_daily_counts c where c.kind = 'file' and c.day >= greatest(g::date, since) and c.day < g::date + 7), 0) as files
        from generate_series(date_trunc('week', since::timestamp), today::timestamp, interval '7 days') g
      ) w
    ),
    'scans', (select coalesce(sum(c.hits), 0) from public.web_daily_counts c where c.kind = 'url' and c.day >= since),
    'files', (select coalesce(sum(c.hits), 0) from public.web_daily_counts c where c.kind = 'file' and c.day >= since),
    'bySource', (
      select coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'hits', s.hits) order by s.hits desc, s.source), '[]'::jsonb)
      from (select v.source, sum(v.hits) as hits from public.web_visits v where v.day >= since and v.source <> 'internal' group by v.source order by 2 desc, 1 limit 20) s
    ),
    'byPath', (
      select coalesce(jsonb_agg(jsonb_build_object('path', p.path, 'hits', p.hits) order by p.hits desc, p.path), '[]'::jsonb)
      from (select v.path, sum(v.hits) as hits from public.web_visits v where v.day >= since group by v.path order by 2 desc, 1 limit 20) p
    ),
    'jobs', jobs
  );
end;
$$;

revoke execute on function public.web_count_visit(text, text), public.web_count_scan(), public.web_is_admin(), public.web_admin_stats(integer) from public, anon, authenticated;
grant execute on function public.web_count_visit(text, text) to anon, authenticated;
grant execute on function public.web_admin_stats(integer) to authenticated;

-- ── 운영자 지정 ─────────────────────────────────────────────────────────────
-- 운영자로 쓸 계정으로 사이트에 한 번 로그인한 뒤, 그 계정의 이메일로 아래를 실행한다
--
--   insert into public.web_admins (owner) select id from auth.users where email = '운영자 이메일';

-- ── 보관 기간 ───────────────────────────────────────────────────────────────
-- 방문 집계와 날짜별 검사 건수는 400일이 지나면 지운다. 석 달 넘는 추이와 지난해 같은 달을 견줄 수 있는 길이다.
-- 하루 줄 수에 끝이 있어(방문 400줄 · 검사 2줄) 무료 DB 용량(500MB)에 비해 작다. pg_cron 을 켠 DB 에서 아래를 한 번 실행한다
--
--   select cron.schedule('web-visit-retention', '37 18 * * *', $job$
--     delete from public.web_visits v where v.day < (now() at time zone 'Asia/Seoul')::date - 400;
--     delete from public.web_daily_counts c where c.day < (now() at time zone 'Asia/Seoul')::date - 400;
--   $job$);
