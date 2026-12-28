# 인스타·스레드 예약 게시

사이트 글을 관리자 화면에서 누르거나 Claude 에게 말로 요청해 인스타그램·스레드에 예약한다.

## 흐름

1. `/admin/insta?id=글ID` 에서 예약 → `sns_save_post()` 가 `sns_posts`·`sns_targets` 에 저장
2. Supabase `pg_cron`(`sns-publish`)이 매분 확인하고, 시간이 된 예약이 있을 때만 `/api/sns/tick` 호출
3. 사이트 서버가 예약 서비스 [Buffer](https://developers.buffer.com) 의 공식 API 로 게시. Buffer 는 `/api/sns/media/<게시물>/<곳>-<순서>.jpg|mp4` 에서 사진·영상을 가져간다
   - 사진은 JPEG 로, 영상은 화질 그대로 파일 순서만 바꿔 그때그때 만든다(저장하지 않음)
4. 결과(게시물 주소 또는 실패 이유)를 `sns_targets` 에 기록

중간에 끊기면 다음 분에 이어서 하고, 게시 명령을 보낸 뒤 답을 못 받았으면 이미 올라갔는지부터 확인한다.

## 비밀 값

환경 변수는 추가하지 않는다. Buffer 키와 호출용 비밀 값은 모두 Supabase Vault 에 있다.
키는 `/admin/sns` 화면에서만 입력한다.

- 키 하나로 인스타·스레드를 함께 연결한다. `sns_private.accounts.user_id` 는 "Buffer 조직 번호:채널 번호".
- 키는 최대 1년이고 자동 연장이 없다. 끝나기 2주 전부터 `/admin/sns` 에 알림이 뜬다.
- 무료 플랜 한도: 키 요청 15분 150번, 하루 600번, 채널당 한 달 1,000번. 한 번 올릴 때 한 곳에 20번 안팎을 쓴다.

Meta 공식 API 를 직접 쓰던 처음 방식은 개발자 등록이 필요해 바꿨다(PR 12 기록에 남아 있음).
그때 만든 DB 의 `sns-refresh-token` 작업과 `sns_worker_tokens`·`sns_worker_save_token` 은
`renewable` 이 항상 false 라 실행될 일이 없다.

## 말로 예약하기 (Claude 용)

미리보기를 보여 주고 사용자의 확인을 받은 뒤 SQL 로 같은 함수를 부른다.

```sql
select public.sns_save_post(jsonb_build_object(
  'destination_id', d.id, 'title', d.title,
  'media', '[{"type":"image","url":"표지 사진"},{"type":"video","url":"..."}]'::jsonb, -- 첫 번째는 표지로 쓸 사진, 최대 10개
  'cover', jsonb_build_object('title', d.title, 'sido', d.sido, 'sigungu', d.sigungu, 'rating', d.rating,
                              'framing', '{"focusX":0.5,"focusY":0.5,"zoom":1}'::jsonb),
  'scheduled_at', '2027-01-05T19:30:00+09:00',
  'targets', jsonb_build_object('instagram', '인스타 글', 'threads', '스레드 글(500바이트까지)')))
from public.destinations d where d.title = '수월봉';
```

- 글은 `lib/insta-caption.ts` 의 `buildInstaCaption`·`buildThreadsText` 와 같은 형식으로 쓴다.
- 스레드 500자는 UTF-8 바이트로 센다(한글 1자 = 3). DB 함수는 글자 수만 확인하므로 `octet_length(글) <= 500` 인지 직접 확인한다.
- 출처(`image_credit`)가 있는 사진은 사이트용으로 받은 외부 사진이므로 기본으로 뺀다.
- 고치기: 같은 함수에 `'id'` 추가 / 취소: `sns_cancel_post(id)` / 직접 올린 글 표시: `sns_mark_posted(글ID, '{instagram,threads}')`

## 나중에 붙일 것

`sns_posts.destination_id` 는 비워 둘 수 있고 `kind` 에 `reel`·`text` 가 예약돼 있다.
다만 게시 코드(`lib/server/sns-publish.ts`)는 지금 사진·영상 묶음(`carousel`)만 처리한다.
