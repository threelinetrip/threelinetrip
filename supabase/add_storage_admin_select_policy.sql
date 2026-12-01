-- =============================================
-- Storage 관리자 전용 SELECT(목록·복사 조회) 정책
-- 공개 버킷은 이미지 주소(/object/public/...)로 보는 데 SELECT 정책이 필요 없습니다.
-- 전체 목록을 아무나 조회할 수 있는 넓은 SELECT 정책을 지우기 전에,
-- 관리자 페이지(이미지 정리·안 쓰는 파일)가 계속 동작하도록 관리자 전용 정책을 먼저 추가합니다.
-- =============================================

drop policy if exists "Storage 관리자 읽기" on storage.objects;

create policy "Storage 관리자 읽기"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'destinations'
    and (auth.jwt() ->> 'email') = 'threelinetrip@gmail.com'
  );
