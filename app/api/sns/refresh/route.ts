import { NextResponse } from "next/server";
import { serverSupabase } from "@/lib/server/sns-db";
import { refreshToken } from "@/lib/server/sns-publish";
import type { SnsPlatform } from "@/lib/sns";

export const maxDuration = 60;

/** 계정 연결(60일)을 일주일마다 연장. DB 가 하루 한 번 확인해 필요할 때만 부른다 */
export async function POST(req: Request) {
  const secret = req.headers.get("x-sns-secret");
  const db = serverSupabase();
  const { data, error } = await db.rpc("sns_worker_tokens", { p_secret: secret });
  if (!secret || error) return NextResponse.json({ ok: false }, { status: 401 });

  for (const a of data as { platform: SnsPlatform; token: string }[]) {
    let result = { p_token: "", p_expires_at: null as string | null, p_error: null as string | null };
    try {
      const r = await refreshToken(a.platform, a.token);
      result = { p_token: r.token, p_expires_at: r.expiresAt.toISOString(), p_error: null };
    } catch (e) {
      result.p_error = e instanceof Error ? e.message : "연결을 연장하지 못했어요.";
    }
    const { error: saveError } = await db.rpc("sns_worker_save_token", { p_secret: secret, p_platform: a.platform, ...result });
    if (saveError) console.error("[sns] 연결 연장 저장 실패", a.platform, saveError.message);
  }
  return NextResponse.json({ ok: true });
}
