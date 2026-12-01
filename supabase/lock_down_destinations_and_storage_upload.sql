-- =============================================
-- 2026-12-01 적용 완료 (Supabase 마이그레이션 lock_down_destinations_and_storage_upload)
-- 1) destinations: RLS 활성화. 읽기는 모두, 등록·수정·삭제는 관리자 이메일 로그인만
-- 2) Storage: 누구나 업로드("Public Upload") -> 관리자 전용 업로드
-- 되돌리려면 아래 [롤백] 참고
-- =============================================

alter table public.destinations enable row level security;

drop policy if exists "destinations 공개 읽기" on public.destinations;
create policy "destinations 공개 읽기"
  on public.destinations for select to anon, authenticated using (true);

drop policy if exists "destinations 관리자 등록" on public.destinations;
create policy "destinations 관리자 등록"
  on public.destinations for insert to authenticated
  with check ((auth.jwt() ->> 'email') = 'threelinetrip@gmail.com');

drop policy if exists "destinations 관리자 수정" on public.destinations;
create policy "destinations 관리자 수정"
  on public.destinations for update to authenticated
  using ((auth.jwt() ->> 'email') = 'threelinetrip@gmail.com')
  with check ((auth.jwt() ->> 'email') = 'threelinetrip@gmail.com');

drop policy if exists "destinations 관리자 삭제" on public.destinations;
create policy "destinations 관리자 삭제"
  on public.destinations for delete to authenticated
  using ((auth.jwt() ->> 'email') = 'threelinetrip@gmail.com');

drop policy if exists "Public Upload" on storage.objects;
drop policy if exists "Storage 업로드 관리자" on storage.objects;
create policy "Storage 업로드 관리자"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'destinations'
    and (auth.jwt() ->> 'email') = 'threelinetrip@gmail.com'
  );

-- [롤백] 문제가 생기면 아래를 실행하면 이전 상태(누구나 쓰기)로 돌아갑니다. 보안상 권장하지 않습니다.
-- alter table public.destinations disable row level security;
-- create policy "Public Upload" on storage.objects for insert to public with check (bucket_id = 'destinations');
