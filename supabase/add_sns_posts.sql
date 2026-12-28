-- =============================================
-- 인스타·스레드 예약 게시
--
--   sns_posts    게시물 하나 (사이트 글 연결은 선택 사항 → 나중에 SNS 전용 게시물도 같은 표를 쓴다)
--   sns_targets  그 게시물을 올릴 곳(인스타/스레드)별 글·상태
--   sns_private  연결 토큰 정보 (API 로는 접근 불가, 토큰 값은 Vault 에 암호화 보관)
--
-- 흐름: 예약 저장(sns_save_post) → 매분 pg_cron 이 시간이 된 예약이 있을 때만
--       사이트의 /api/sns/tick 호출 → sns_worker_* 함수로 하나씩 꺼내 게시
-- =============================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

create schema if not exists sns_private;
revoke all on schema sns_private from public, anon, authenticated;

-- ── 표 ──────────────────────────────────────

create table public.sns_posts (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null default 'carousel' check (kind in ('carousel', 'reel', 'text')),
  destination_id uuid references public.destinations(id) on delete set null,
  title          text not null default '',
  -- [{type:'image'|'video', url}]  첫 항목이 표지 사진
  media          jsonb not null default '[]',
  -- 표지에 넣을 글자와 사진 위치 {title, sido, sigungu, rating, framing}. null 이면 표지 글자 없이 사진 그대로
  cover          jsonb,
  scheduled_at   timestamptz not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table public.sns_targets (
  post_id       uuid not null references public.sns_posts(id) on delete cascade,
  platform      text not null check (platform in ('instagram', 'threads')),
  caption       text not null default '',
  status        text not null default 'scheduled'
                check (status in ('scheduled', 'working', 'posted', 'failed', 'cancelled')),
  -- Meta 에 만들어 둔 준비물 id. 중간에 끊겨도 이어서 하고, 두 번 올라가지 않게 한다
  progress      jsonb not null default '{}',
  attempts      int not null default 0,
  locked_until  timestamptz,
  error         text,
  permalink     text,
  posted_at     timestamptz,
  primary key (post_id, platform)
);

create index sns_posts_destination_idx on public.sns_posts (destination_id);
create index sns_targets_pending_idx on public.sns_targets (status) where status in ('scheduled', 'working');

create table sns_private.accounts (
  platform     text primary key check (platform in ('instagram', 'threads')),
  user_id      text not null,
  username     text not null default '',
  secret_id    uuid not null,
  expires_at   timestamptz,                    -- null = 만료 없음
  renewable    boolean not null default true,  -- 매주 자동 연장 대상인지
  refreshed_at timestamptz not null default now(),
  error        text
);

-- ── 권한 ─────────────────────────────────────

-- 관리자 로그인, 또는 DB 에 직접 접속한 운영자(SQL Editor·Claude)
create function sns_private.is_admin() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'email', '') = 'threelinetrip@gmail.com'
      or session_user = 'postgres'
$$;

create function sns_private.check_secret(p_secret text) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_secret is null or not exists (
    select 1 from vault.decrypted_secrets
    where name = 'sns_worker_secret' and decrypted_secret = p_secret
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end $$;

alter table public.sns_posts enable row level security;
alter table public.sns_targets enable row level security;
revoke all on public.sns_posts, public.sns_targets from anon, authenticated;
grant select on public.sns_posts, public.sns_targets to authenticated;

create policy "sns_posts 관리자 읽기" on public.sns_posts for select to authenticated
  using ((auth.jwt() ->> 'email') = 'threelinetrip@gmail.com');
create policy "sns_targets 관리자 읽기" on public.sns_targets for select to authenticated
  using ((auth.jwt() ->> 'email') = 'threelinetrip@gmail.com');
-- 쓰기는 아래 함수로만 한다

-- ── 예약 저장·취소·다시 올리기 (관리자 화면, Claude 공용) ──────────

-- p: {id?, destination_id?, title, kind?, media, cover?, scheduled_at, targets: {instagram?: 글, threads?: 글}}
-- id 를 주면 아직 올라가지 않은 예약을 고친다
create function public.sns_save_post(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid := (p ->> 'id')::uuid;
  v_dest  uuid := (p ->> 'destination_id')::uuid;
  v_kind  text := coalesce(p ->> 'kind', 'carousel');
  v_media jsonb := coalesce(p -> 'media', '[]');
  v_at    timestamptz := (p ->> 'scheduled_at')::timestamptz;
  v_cover jsonb := nullif(p -> 'cover', 'null'::jsonb);
  t       record;
begin
  if not sns_private.is_admin() then
    raise exception '관리자만 예약할 수 있어요.' using errcode = '42501';
  end if;
  if v_at is null then raise exception '올릴 시간을 정해 주세요.'; end if;
  if coalesce(p -> 'targets', '{}') = '{}' then raise exception '올릴 곳을 골라 주세요.'; end if;
  if v_kind <> 'carousel' then raise exception '아직 사진·영상 묶음만 올릴 수 있어요.'; end if;
  if jsonb_array_length(v_media) not between 1 and 10 then
    raise exception '사진·영상은 1개에서 10개까지 올릴 수 있어요.';
  end if;
  if v_media -> 0 ->> 'type' is distinct from 'image' then
    raise exception '첫 번째는 표지로 쓸 사진이어야 해요.';
  end if;

  if v_id is not null then
    perform 1 from public.sns_targets where post_id = v_id for update;
    if exists (select 1 from public.sns_targets where post_id = v_id and status in ('working', 'posted')) then
      raise exception '이미 올라갔거나 올리는 중이라 고칠 수 없어요.';
    end if;
    update public.sns_posts
       set title = coalesce(p ->> 'title', ''), kind = v_kind, media = v_media, cover = v_cover,
           scheduled_at = v_at, updated_at = now()
     where id = v_id;
    if not found then raise exception '예약을 찾지 못했어요.'; end if;
    delete from public.sns_targets where post_id = v_id;
  else
    insert into public.sns_posts (destination_id, title, kind, media, cover, scheduled_at)
    values (v_dest, coalesce(p ->> 'title', ''), v_kind, v_media, v_cover, v_at)
    returning id into v_id;
  end if;

  for t in select key, value from jsonb_each_text(p -> 'targets') loop
    if t.key = 'threads' and char_length(t.value) > 500 then
      raise exception '스레드 글은 500자까지예요. (지금 %자)', char_length(t.value);
    end if;
    if t.key = 'instagram' and char_length(t.value) > 2200 then
      raise exception '인스타 글은 2,200자까지예요. (지금 %자)', char_length(t.value);
    end if;
    -- 같은 글이 같은 곳에 두 번 예약되는 실수를 막는다
    if v_dest is not null and exists (
      select 1 from public.sns_targets x join public.sns_posts y on y.id = x.post_id
      where y.destination_id = v_dest and x.platform = t.key
        and x.status in ('scheduled', 'working') and y.id <> v_id
    ) then
      raise exception '이 글은 이미 예약돼 있어요. 먼저 그 예약을 고치거나 취소해 주세요.';
    end if;
    insert into public.sns_targets (post_id, platform, caption) values (v_id, t.key, t.value);
  end loop;
  return v_id;
end $$;

-- 예약 취소. 이미 올라간 곳은 그대로 둔다
create function public.sns_cancel_post(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not sns_private.is_admin() then
    raise exception '관리자만 취소할 수 있어요.' using errcode = '42501';
  end if;
  update public.sns_targets set status = 'cancelled'
   where post_id = p_id and status in ('scheduled', 'failed');
  if not found then raise exception '취소할 예약이 없어요. 이미 올라갔거나 올리는 중이에요.'; end if;
end $$;

-- 실패한 곳만 바로 다시 올리기
create function public.sns_retry_target(p_id uuid, p_platform text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not sns_private.is_admin() then
    raise exception '관리자만 할 수 있어요.' using errcode = '42501';
  end if;
  update public.sns_targets
     set status = 'scheduled', attempts = 0, locked_until = null, error = null,
         -- 게시 명령까지 갔던 건은 준비물 id 를 남겨, 이미 올라갔는지부터 확인하게 한다
         progress = case when progress ? 'publishing_at' then progress else '{}' end
   where post_id = p_id and platform = p_platform and status = 'failed';
  if not found then raise exception '다시 올릴 수 있는 상태가 아니에요.'; end if;
end $$;

-- 앱에서 직접 올린 예전 글을 "올림"으로 표시
create function public.sns_mark_posted(p_destination_id uuid, p_platforms text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not sns_private.is_admin() then
    raise exception '관리자만 할 수 있어요.' using errcode = '42501';
  end if;
  insert into public.sns_posts (destination_id, title, scheduled_at)
  select id, title, now() from public.destinations where id = p_destination_id
  returning id into v_id;
  if v_id is null then raise exception '글을 찾지 못했어요.'; end if;
  insert into public.sns_targets (post_id, platform, status, posted_at)
  select v_id, x, 'posted', now() from unnest(p_platforms) x;
end $$;

-- ── 계정 연결 ──────────────────────────────────

create function sns_private.store_token(
  p_platform text, p_user_id text, p_username text, p_token text, p_expires_at timestamptz, p_renewable boolean
) returns void
language plpgsql set search_path = '' as $$
declare v_secret uuid;
begin
  select secret_id into v_secret from sns_private.accounts where platform = p_platform;
  if v_secret is null then
    v_secret := vault.create_secret(p_token, 'sns_token_' || p_platform);
  else
    perform vault.update_secret(v_secret, p_token);
  end if;
  insert into sns_private.accounts (platform, user_id, username, secret_id, expires_at, renewable)
  values (p_platform, p_user_id, p_username, v_secret, p_expires_at, p_renewable)
  on conflict (platform) do update
    set user_id = excluded.user_id, username = excluded.username,
        expires_at = excluded.expires_at, renewable = excluded.renewable, refreshed_at = now(), error = null;
end $$;

create function public.sns_connect(
  p_platform text, p_user_id text, p_username text, p_token text, p_expires_at timestamptz, p_renewable boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not sns_private.is_admin() then
    raise exception '관리자만 연결할 수 있어요.' using errcode = '42501';
  end if;
  perform sns_private.store_token(p_platform, p_user_id, p_username, p_token, p_expires_at, p_renewable);
end $$;

-- 화면에 보여 줄 연결 상태 (토큰 값은 절대 돌려주지 않는다)
create function public.sns_account_status()
returns table (platform text, username text, expires_at timestamptz, renewable boolean, error text)
language plpgsql security definer set search_path = '' as $$
begin
  if not sns_private.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query select a.platform, a.username, a.expires_at, a.renewable, a.error from sns_private.accounts a;
end $$;

-- ── 자동 게시 작업자 (사이트 서버, 비밀 값으로만 호출) ─────────────

-- 시간이 된 것 하나를 꺼낸다. 3분 동안 다른 작업자가 못 집게 잠근다
create function public.sns_worker_claim(p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.sns_targets;
  v jsonb;
begin
  perform sns_private.check_secret(p_secret);
  select x.* into t
    from public.sns_targets x join public.sns_posts y on y.id = x.post_id
   where x.status in ('scheduled', 'working')
     and y.scheduled_at <= now()
     and (x.locked_until is null or x.locked_until < now())
   order by y.scheduled_at, x.platform
   limit 1
   for update of x skip locked;
  if not found then return null; end if;

  update public.sns_targets
     set status = 'working', locked_until = now() + interval '3 minutes', attempts = attempts + 1
   where post_id = t.post_id and platform = t.platform;

  select jsonb_build_object(
           'post_id', y.id, 'kind', y.kind, 'media', y.media, 'platform', t.platform,
           'caption', t.caption, 'progress', t.progress, 'attempts', t.attempts + 1,
           'user_id', a.user_id, 'token', s.decrypted_secret)
    into v
    from public.sns_posts y
    left join sns_private.accounts a on a.platform = t.platform
    left join vault.decrypted_secrets s on s.id = a.secret_id
   where y.id = t.post_id;
  return v;
end $$;

-- p: {status?, progress?, error?, permalink?, release?}
create function public.sns_worker_update(p_secret text, p_post_id uuid, p_platform text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform sns_private.check_secret(p_secret);
  update public.sns_targets
     set status       = coalesce(p ->> 'status', status),
         progress     = coalesce(p -> 'progress', progress),
         error        = case when p ? 'error' then p ->> 'error' else error end,
         permalink    = coalesce(p ->> 'permalink', permalink),
         posted_at    = case when p ->> 'status' = 'posted' then now() else posted_at end,
         locked_until = case when p ? 'release' or p ->> 'status' in ('posted', 'failed')
                             then null else locked_until end
   where post_id = p_post_id and platform = p_platform;
end $$;

-- 연장할 때가 된 연결 (일주일에 한 번)
create function public.sns_worker_tokens(p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform sns_private.check_secret(p_secret);
  return coalesce((
    select jsonb_agg(jsonb_build_object('platform', a.platform, 'user_id', a.user_id,
                                        'username', a.username, 'token', s.decrypted_secret))
      from sns_private.accounts a join vault.decrypted_secrets s on s.id = a.secret_id
     where a.renewable and a.refreshed_at < now() - interval '7 days'), '[]');
end $$;

create function public.sns_worker_save_token(
  p_secret text, p_platform text, p_token text, p_expires_at timestamptz, p_error text
) returns void
language plpgsql security definer set search_path = '' as $$
declare a sns_private.accounts;
begin
  perform sns_private.check_secret(p_secret);
  if p_error is not null then
    update sns_private.accounts set error = p_error where platform = p_platform;
    return;
  end if;
  select * into a from sns_private.accounts where platform = p_platform;
  perform sns_private.store_token(p_platform, a.user_id, a.username, p_token, p_expires_at, true);
end $$;

-- Meta 가 사진을 가져갈 때 쓰는 정보. 게시물 번호(추측 불가)를 알아야 하고, 어차피 공개될 사진 주소만 나온다
create function public.sns_media(p_post_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('media', media, 'cover', cover) from public.sns_posts where id = p_post_id
$$;

-- 함수 실행 권한: 기본 공개를 모두 거두고 필요한 만큼만 연다
revoke execute on all functions in schema sns_private from public, anon, authenticated;
revoke execute on function
  public.sns_save_post(jsonb), public.sns_cancel_post(uuid), public.sns_retry_target(uuid, text),
  public.sns_mark_posted(uuid, text[]), public.sns_connect(text, text, text, text, timestamptz, boolean),
  public.sns_account_status(), public.sns_worker_claim(text),
  public.sns_worker_update(text, uuid, text, jsonb), public.sns_worker_tokens(text),
  public.sns_worker_save_token(text, text, text, timestamptz, text), public.sns_media(uuid)
  from public, anon, authenticated;
grant execute on function
  public.sns_save_post(jsonb), public.sns_cancel_post(uuid), public.sns_retry_target(uuid, text),
  public.sns_mark_posted(uuid, text[]), public.sns_connect(text, text, text, text, timestamptz, boolean),
  public.sns_account_status() to authenticated;
grant execute on function
  public.sns_worker_claim(text), public.sns_worker_update(text, uuid, text, jsonb),
  public.sns_worker_tokens(text), public.sns_worker_save_token(text, text, text, timestamptz, text),
  public.sns_media(uuid) to anon, authenticated;

-- ── 매분 확인 (올릴 것이 있을 때만 사이트를 부른다) ────────────────

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'sns_worker_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'sns_worker_secret');
  end if;
end $$;

create function sns_private.call_site(p_path text) returns void
language sql set search_path = '' as $$
  select net.http_post(
    url := 'https://www.thlt.kr' || p_path,
    headers := jsonb_build_object('content-type', 'application/json', 'x-sns-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'sns_worker_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000)
$$;
revoke execute on function sns_private.call_site(text) from public, anon, authenticated;

select cron.schedule('sns-publish', '* * * * *', $$
  select sns_private.call_site('/api/sns/tick')
  where exists (
    select 1 from public.sns_targets t join public.sns_posts p on p.id = t.post_id
    where t.status in ('scheduled', 'working') and p.scheduled_at <= now()
      and (t.locked_until is null or t.locked_until < now()))
$$);

select cron.schedule('sns-refresh-token', '17 19 * * *', $$
  select sns_private.call_site('/api/sns/refresh')
  where exists (select 1 from sns_private.accounts where renewable and refreshed_at < now() - interval '7 days')
$$);

-- 매분 실행 기록이 쌓이지 않게 일주일 지난 것은 지운다
select cron.schedule('sns-clean-log', '40 19 * * *', $$
  delete from cron.job_run_details where end_time < now() - interval '7 days'
$$);

-- [되돌리기]
-- select cron.unschedule(jobname) from cron.job where jobname like 'sns-%';
-- drop function public.sns_save_post, public.sns_cancel_post, public.sns_retry_target, public.sns_mark_posted,
--   public.sns_connect, public.sns_account_status, public.sns_worker_claim, public.sns_worker_update,
--   public.sns_worker_tokens, public.sns_worker_save_token, public.sns_media;
-- drop table public.sns_targets, public.sns_posts; drop schema sns_private cascade;
-- delete from vault.secrets where name like 'sns_%';
