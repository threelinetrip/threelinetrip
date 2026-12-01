-- =============================================
-- Storage 정책 정리 (2026-12-01 기준 실제 정책 확인 후 작성)
-- 기존: "Public Access"(SELECT, 전체 공개), "Public Upload"(INSERT, 전체 공개)
-- 공개 버킷의 이미지 주소는 SELECT 정책 없이도 열리므로 전체 목록 공개 정책을 제거합니다.
-- =============================================

-- [A] 필수 -----------------------------------------------------------
-- 1) 누구나 파일 목록을 조회할 수 있던 정책 제거 (관리자 전용 SELECT 는 add_storage_admin_select_policy.sql 에서 추가)
drop policy if exists "Public Access" on storage.objects;

-- 2) 관리자 삭제 정책 추가
--    기존에는 DELETE 정책이 없어 글 수정·삭제 시 사진 정리와 "휴지통 비우기"가 조용히 실패했습니다.
drop policy if exists "Storage 삭제 관리자" on storage.objects;
create policy "Storage 삭제 관리자"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'destinations'
    and (auth.jwt() ->> 'email') = 'threelinetrip@gmail.com'
  );

-- [B] 권장 (A 적용 후 업로드 테스트를 거쳐 적용) ----------------------
-- 누구나 파일을 올릴 수 있던 "Public Upload" 를 관리자 전용으로 교체
-- drop policy if exists "Public Upload" on storage.objects;
-- drop policy if exists "Storage 업로드 관리자" on storage.objects;
-- create policy "Storage 업로드 관리자"
--   on storage.objects for insert
--   to authenticated
--   with check (
--     bucket_id = 'destinations'
--     and (auth.jwt() ->> 'email') = 'threelinetrip@gmail.com'
--   );
