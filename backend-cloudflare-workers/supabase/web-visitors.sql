-- ─────────────────────────────────────────────────────────────────────────────
-- web-visitors.sql — 방문자 수 · 접속 환경 · 로봇 방문의 날짜별 합계와 운영 현황의 추가 수치. web-admin.sql 다음에 적용한다.
--
-- 사람을 가리키는 값은 여기에도 없다. 방문자에게 번호를 붙이지 않는다.
-- 방문자 수는 Worker 가 브라우저 쿠키의 "마지막으로 온 날짜"를 보고 그날 · 그 주 · 그 달의 첫 방문일 때만 하나씩 더한다.
-- 나라 · 기기 · 브라우저 · 운영체제 · 언어도 이름별 합계로만 남긴다. IP, 브라우저 정보 원문, 계정은 받지 않는다.
-- ─────────────────────────────────────────────────────────────────────────────

-- 날짜 · 갈래 · 이름별 횟수
--   visitor  day(그날의 방문자) · week(그 주에 처음) · month(그 달에 처음) · new(처음 온 브라우저) · back(다시 온 브라우저) · untracked(추적 거부 신호를 보낸 브라우저의 유입)
--   gap      다시 온 방문자가 며칠 만에 왔는가(1 · 2-7 · 8-30 · 31plus)
--   country · device · browser · os · lang   방문자 한 사람에 하루 한 번 더한 접속 환경
--   hour     화면을 연 시각(한국 시간, 00~23)
--   bot      이름을 아는 로봇의 화면 요청. 화면 조회에는 넣지 않는다
--   internal 운영 현황을 연 브라우저의 조회. 화면 조회에는 넣지 않는다
create table public.web_visit_facets (
  day  date not null,
  kind text not null check (kind in ('visitor', 'gap', 'country', 'device', 'browser', 'os', 'lang', 'hour', 'bot', 'internal')),
  key  text not null check (key ~ '^[A-Za-z0-9._-]{1,32}$'),
  hits integer not null default 0 check (hits >= 0),
  primary key (day, kind, key)
);

alter table public.web_visit_facets enable row level security;
-- 정책을 두지 않는다. 아래 함수로만 읽고 쓴다
revoke all on public.web_visit_facets from anon, authenticated;

-- 화면 요청 한 번을 센다. 조회는 web_count_visit 이 그대로 세고, 여기서는 그날의 합계를 더한다.
-- p_path 가 null 이면 조회로 세지 않는다(로봇 · 운영자). 누구나 부를 수 있으므로 받는 값을 좁힌다 —
-- 한 번에 12개까지, 갈래는 정해진 이름만, 이름은 짧은 영문 · 숫자만. 하루에 생기는 줄 수에도 끝을 둔다
create function public.web_count_view(p_path text, p_source text, p_facets text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  today date := public.web_today();
  item  text;
  cut   integer;
  k     text;
  v     text;
begin
  if p_path is not null then
    perform public.web_count_visit(p_path, p_source);
  end if;
  if p_facets is null or coalesce(array_length(p_facets, 1), 0) > 12 then
    return;
  end if;
  foreach item in array p_facets loop
    cut := position(':' in coalesce(item, ''));
    if cut < 2 then
      continue;
    end if;
    k := left(item, cut - 1);
    v := substr(item, cut + 1);
    if k not in ('visitor', 'gap', 'country', 'device', 'browser', 'os', 'lang', 'hour', 'bot', 'internal') or v !~ '^[A-Za-z0-9._-]{1,32}$' then
      continue;
    end if;
    update public.web_visit_facets f set hits = f.hits + 1 where f.day = today and f.kind = k and f.key = v;
    if found then
      continue;
    end if;
    if (select count(*) from public.web_visit_facets f where f.day = today) >= 400 then
      continue;
    end if;
    insert into public.web_visit_facets as f (day, kind, key, hits) values (today, k, v, 1)
    on conflict (day, kind, key) do update set hits = f.hits + 1;
  end loop;
end;
$$;

-- 운영 현황의 추가 수치. 운영자가 아니면 null 을 돌려준다. web_admin_stats 와 같은 기간을 본다
create function public.web_admin_insights(p_days integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  today     date := public.web_today();
  span      integer := least(greatest(coalesce(p_days, 91), 1), 400);
  since     date;
  providers jsonb := '[]'::jsonb;
  shares    bigint := 0;
  api_keys  bigint := 0;
  api_calls bigint := 0;
  watches   bigint := 0;
begin
  if not public.web_is_admin() then
    return null;
  end if;
  since := today - (span - 1);

  -- 가입 수단별 계정 수. 한 계정이 두 수단을 이으면 양쪽에 하나씩 센다
  if to_regclass('auth.identities') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('key', p.provider, 'hits', p.hits) order by p.hits desc, p.provider), '[]'::jsonb)
      from (select i.provider, count(distinct i.user_id) as hits from auth.identities i group by i.provider) p
    $q$ into providers;
  end if;
  -- 공유 링크 · API 키 · 재검사 목록은 web-extras.sql 을 적용한 DB 에만 있다
  if to_regclass('public.web_shares') is not null then
    execute 'select count(*) from public.web_shares s where s.expires_at > now()' into shares;
    execute 'select count(*) from public.web_api_keys k where k.revoked_at is null' into api_keys;
    execute 'select coalesce(sum(u.calls), 0) from public.web_api_usage u where u.day >= $1' into api_calls using since;
    execute 'select count(*) from public.web_watches' into watches;
  end if;

  return jsonb_build_object(
    'visitors', (select coalesce(sum(f.hits), 0) from public.web_visit_facets f where f.kind = 'visitor' and f.key = 'day' and f.day >= since),
    'visitorsToday', (select coalesce(sum(f.hits), 0) from public.web_visit_facets f where f.kind = 'visitor' and f.key = 'day' and f.day = today),
    'visitorsWeek', (select coalesce(sum(f.hits), 0) from public.web_visit_facets f where f.kind = 'visitor' and f.key = 'week' and f.day >= date_trunc('week', today::timestamp)::date),
    'visitorsMonth', (select coalesce(sum(f.hits), 0) from public.web_visit_facets f where f.kind = 'visitor' and f.key = 'month' and f.day >= date_trunc('month', today::timestamp)::date),
    'visitorsNew', (select coalesce(sum(f.hits), 0) from public.web_visit_facets f where f.kind = 'visitor' and f.key = 'new' and f.day >= since),
    'visitorsBack', (select coalesce(sum(f.hits), 0) from public.web_visit_facets f where f.kind = 'visitor' and f.key = 'back' and f.day >= since),
    'untracked', (select coalesce(sum(f.hits), 0) from public.web_visit_facets f where f.kind = 'visitor' and f.key = 'untracked' and f.day >= since),
    'internalViews', (select coalesce(sum(f.hits), 0) from public.web_visit_facets f where f.kind = 'internal' and f.day >= since),
    -- 방문자 집계를 시작한 날. 그 전의 조회에는 방문자 수가 없다
    'visitorsSince', (select min(f.day) from public.web_visit_facets f where f.kind = 'visitor'),
    'visitorsByDay', (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'visitors', d.visitors, 'fresh', d.fresh) order by d.day), '[]'::jsonb)
      from (
        select f.day,
          coalesce(sum(f.hits) filter (where f.key = 'day'), 0) as visitors,
          coalesce(sum(f.hits) filter (where f.key = 'new'), 0) as fresh
        from public.web_visit_facets f where f.kind = 'visitor' and f.day >= since group by f.day
      ) d
    ),
    -- 한 주는 월요일에 시작한다. 그 주에 처음 온 방문만 더했으므로 한 주 안에서 같은 브라우저를 두 번 세지 않는다
    'visitorsByWeek', (
      select coalesce(jsonb_agg(jsonb_build_object('week', w.week, 'visitors', w.visitors) order by w.week), '[]'::jsonb)
      from (
        select date_trunc('week', f.day::timestamp)::date as week, sum(f.hits) as visitors
        from public.web_visit_facets f where f.kind = 'visitor' and f.key = 'week' and f.day >= since group by 1
      ) w
    ),
    'facets', (
      select coalesce(jsonb_object_agg(g.kind, g.items), '{}'::jsonb)
      from (
        select r.kind, jsonb_agg(jsonb_build_object('key', r.key, 'hits', r.hits) order by r.hits desc, r.key) as items
        from (
          select t.kind, t.key, t.hits, row_number() over (partition by t.kind order by t.hits desc, t.key) as place
          from (select f.kind, f.key, sum(f.hits) as hits from public.web_visit_facets f where f.day >= since and f.kind in ('gap', 'country', 'device', 'browser', 'os', 'lang', 'hour', 'bot') group by f.kind, f.key) t
        ) r
        where r.place <= 30
        group by r.kind
      ) g
    ),
    'providers', providers,
    'activeAccounts', (select count(distinct u.owner) from public.web_usage u where u.day >= since and u.scans + u.files > 0),
    'shares', shares,
    'apiKeys', api_keys,
    'apiCalls', api_calls,
    'watches', watches
  );
end;
$$;

revoke execute on function public.web_count_view(text, text, text[]), public.web_admin_insights(integer) from public, anon, authenticated;
grant execute on function public.web_count_view(text, text, text[]) to anon, authenticated;
grant execute on function public.web_admin_insights(integer) to authenticated;

-- ── 보관 기간 ───────────────────────────────────────────────────────────────
-- 화면 조회 집계와 같이 400일이 지나면 지운다. 하루 줄 수에 끝이 있어(400줄) 무료 DB 용량에 비해 작다.
-- pg_cron 을 켠 DB 에서 아래를 한 번 실행한다
--
--   select cron.schedule('web-facet-retention', '41 18 * * *', $job$
--     delete from public.web_visit_facets f where f.day < (now() at time zone 'Asia/Seoul')::date - 400;
--   $job$);
