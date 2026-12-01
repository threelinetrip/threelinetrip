-- ============================================================
-- 조회 기록 분류 (로봇 / 운영자 / 단기 반복) — 기록은 남기고 집계에서만 제외
-- ============================================================

alter table public.view_logs
  add column if not exists is_bot     boolean not null default false,
  add column if not exists is_owner   boolean not null default false,
  add column if not exists is_repeat  boolean not null default false,
  add column if not exists utm_source text    not null default '';

-- 기존 기록 분류: 로봇
update public.view_logs
set is_bot = true
where user_agent = ''
   or user_agent ~* '(bot|crawl|spider|slurp|scrap|fetch|preview|headless|inspectiontool|read-aloud|lighthouse|pagespeed|webindexer|yeti|daumoa|dataprovider|facebookexternalhit|meta-external|python|curl|wget|axios|node-fetch|go-http|java/|phantom|puppeteer|playwright|selenium|nexus 5x build/mmb29p)';

-- 기존 기록 분류: 운영자 (배포 화면·GitHub·Claude 앱에서 연 기록)
update public.view_logs
set is_owner = true
where referrer ~* '(vercel\.com|github\.com)'
   or user_agent ~* 'Claude/';

-- 기존 기록 분류: 같은 기기(UA 기준)·같은 페이지·같은 이벤트를 30분 안에 다시 연 기록
with ordered as (
  select id,
         created_at,
         lag(created_at) over (
           partition by user_agent, coalesce(destination_id::text, 'main'), event_type
           order by created_at
         ) as prev_at
  from public.view_logs
)
update public.view_logs v
set is_repeat = true
from ordered o
where v.id = o.id
  and o.prev_at is not null
  and o.created_at - o.prev_at < interval '30 minutes';

-- 집계용 뷰: 실제 방문만 (조회 권한은 view_logs 의 RLS 를 그대로 따름)
create or replace view public.view_logs_clean
with (security_invoker = true) as
select *
from public.view_logs
where not is_bot and not is_owner and not is_repeat;

grant select on public.view_logs_clean to authenticated;

-- 게시글별 통계 함수도 실제 방문만 집계
create or replace function public.get_destination_stats(since_timestamptz timestamptz default null)
returns table(
  destination_id uuid,
  view_count     bigint,
  share_count    bigint
)
language sql
security definer
set search_path = public
as $$
  select
    destination_id,
    count(*) filter (where event_type = 'view')  as view_count,
    count(*) filter (where event_type = 'share') as share_count
  from public.view_logs
  where destination_id is not null
    and not is_bot and not is_owner and not is_repeat
    and (since_timestamptz is null or created_at >= since_timestamptz)
  group by destination_id;
$$;
