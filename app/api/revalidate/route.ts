import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import { isAdminEmail } from "@/lib/auth";

/**
 * 관리자가 글을 등록·수정·삭제한 직후 호출: 미리 만들어 둔 페이지(홈·상세·관련 여행지)를 바로 새로 만든다.
 * 관리자 로그인 토큰이 있어야만 동작한다.
 */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ ok: false }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.json({ ok: false }, { status: 500 });

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !isAdminEmail(data.user?.email)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  // 관련 여행지 목록이 다른 상세 페이지에도 들어가므로 사이트 전체를 갱신 (글 45개 규모라 부담 없음)
  revalidatePath("/", "layout");
  return NextResponse.json({ ok: true });
}
