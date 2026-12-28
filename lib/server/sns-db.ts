import { createClient } from "@supabase/supabase-js";

/**
 * 서버용 연결. 별도 비밀 환경 변수 없이,
 * 예약 실행은 DB 가 보낸 비밀 값(x-sns-secret)을, 관리자 작업은 로그인 토큰을 그대로 DB 에 전달해 DB 가 확인한다.
 */
export function serverSupabase(accessToken?: string) {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    },
  });
}
