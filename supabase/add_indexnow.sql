-- =============================================
-- 네이버에 새 글·고친 글 자동으로 알리기 (IndexNow)
--
-- 10분마다 글 내용이 마지막으로 알린 것과 다른지 비교해, 다르면 네이버에 주소를 보낸다.
-- 표를 직접 비교하므로 관리자 화면에서 고치든 SQL 로 고치든 똑같이 동작한다. (조회수 변화는 무시)
--
-- 키는 비밀이 아니다. 사이트의 /<키>.txt 로 공개해 두는 소유 확인용 값이라, 그 파일을 지우면 안 된다.
-- 키 파일이 배포된 뒤에 이 SQL 을 실행할 것.
-- =============================================

create schema if not exists seo_private;
revoke all on schema seo_private from public, anon, authenticated;

create table seo_private.indexnow (
  destination_id uuid primary key references public.destinations(id) on delete cascade,
  hash           text not null,                       -- 지금 글 내용
  changed_at     timestamptz not null default now(),  -- 그 내용을 처음 본 때
  warmed_at      timestamptz,                         -- 사이트 페이지를 새 내용으로 갱신시킨 때
  request_id     bigint,                              -- 보내고 답을 기다리는 요청
  requested_hash text,
  requested_at   timestamptz,
  sent_hash      text,                                -- 네이버가 받았다고 답한 내용
  sent_at        timestamptz,
  attempts       int not null default 0,
  retry_at       timestamptz,
  last_result    text
);

create function seo_private.indexnow_tick() returns void
language plpgsql set search_path = '' as $$
declare
  v_key  constant text := '6326766e9f102fdad6dfb56de3ec5f9a';
  v_site constant text := 'https://www.thlt.kr';
  v_urls jsonb;
  v_ids  uuid[];
  v_req  bigint;
  v_opened int;
begin
  -- 1) 지난번에 보낸 요청의 답 확인. 200·202 가 접수, 나머지는 1시간·2시간·4시간… (최대 하루) 뒤 다시
  update seo_private.indexnow i
     set sent_hash = requested_hash, sent_at = r.created, request_id = null,
         attempts = 0, retry_at = null, last_result = r.status_code::text
    from net._http_response r
   where r.id = i.request_id and r.status_code in (200, 202);

  update seo_private.indexnow i
     set request_id = null, attempts = attempts + 1,
         retry_at = now() + least(interval '1 hour' * power(2, least(attempts, 5)), interval '1 day'),
         last_result = coalesce(
           (select concat_ws(' ', r.status_code, r.error_msg, left(r.content, 200))
              from net._http_response r where r.id = i.request_id), '답 없음')
   where request_id is not null
     and (exists (select 1 from net._http_response r where r.id = i.request_id)
          or requested_at < now() - interval '15 minutes');

  -- 2) 새 글·바뀐 글 찾기
  insert into seo_private.indexnow as i (destination_id, hash)
  select d.id, md5(jsonb_build_array(d.title, d.sido, d.sigungu, d.address, d.summary, d.rating,
                                     d.image_urls, d.main_image_index, d.image_credit)::text)
    from public.destinations d
  on conflict (destination_id) do update
     set hash = excluded.hash, changed_at = now(), warmed_at = null
   where i.hash <> excluded.hash;

  -- 3) 사이트 페이지를 한 번 열어 새 내용으로 갱신시킨다.
  --    페이지는 1시간 동안 예전 내용을 보여 줄 수 있어, 이미 알린 글을 고친 경우엔 1시간 뒤에 연다
  with due as (
    update seo_private.indexnow
       set warmed_at = now()
     where hash is distinct from sent_hash and warmed_at is null
       and changed_at <= now() - case when sent_hash is null then interval '5 minutes' else interval '61 minutes' end
    returning destination_id
  )
  select count(net.http_get(v_site || '/destination/' || destination_id, timeout_milliseconds := 20000))
    into v_opened from due;

  -- 4) 갱신된 글 주소를 한 번에 보낸다
  select array_agg(destination_id), jsonb_agg(v_site || '/destination/' || destination_id)
    into v_ids, v_urls
    from seo_private.indexnow
   where hash is distinct from sent_hash and request_id is null
     and warmed_at < now() - interval '2 minutes'
     and (retry_at is null or retry_at <= now());
  if v_ids is null then return; end if;

  v_req := net.http_post(
    url := 'https://searchadvisor.naver.com/indexnow',
    body := jsonb_build_object('host', 'www.thlt.kr', 'key', v_key,
                               'keyLocation', v_site || '/' || v_key || '.txt', 'urlList', v_urls),
    timeout_milliseconds := 20000);
  update seo_private.indexnow
     set request_id = v_req, requested_hash = hash, requested_at = now()
   where destination_id = any (v_ids);
end $$;
revoke execute on function seo_private.indexnow_tick() from public, anon, authenticated;

select cron.schedule('naver-indexnow', '*/10 * * * *', 'select seo_private.indexnow_tick()');

-- [확인] select d.title, i.sent_at, i.last_result, i.retry_at
--          from seo_private.indexnow i join public.destinations d on d.id = i.destination_id order by i.sent_at desc nulls first;
-- [되돌리기] select cron.unschedule('naver-indexnow'); drop schema seo_private cascade;
