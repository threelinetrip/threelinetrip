import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@supabase/supabase-js";

/**
 * 관리자가 글을 등록·수정·삭제한 직후 호출 → 메인·상세·지역·사이트맵 캐시(1시간)를 즉시 갱신
 * 로그인한 관리자 세션 토큰이 있어야 동작
 */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ ok: false }, { status: 401 });

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return NextResponse.json({ ok: false }, { status: 401 });

  revalidatePath("/");
  revalidatePath("/destination/[id]", "page");
  revalidatePath("/region");
  revalidatePath("/region/[region]", "page");
  revalidatePath("/sitemap.xml");
  return NextResponse.json({ ok: true });
}
