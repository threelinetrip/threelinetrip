-- =============================================
-- Storage 덮어쓰기(UPDATE) 정책
-- 관리자 "이미지 정리" 페이지가 같은 경로에 줄인 이미지를 덮어쓰려면 필요합니다.
-- 관리자 이메일로 로그인한 경우에만 허용합니다.
-- =============================================

drop policy if exists "Storage 덮어쓰기 관리자" on storage.objects;

create policy "Storage 덮어쓰기 관리자"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'destinations'
    and (auth.jwt() ->> 'email') = 'threelinetrip@gmail.com'
  )
  with check (
    bucket_id = 'destinations'
    and (auth.jwt() ->> 'email') = 'threelinetrip@gmail.com'
  );
