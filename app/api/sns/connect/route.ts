import { NextResponse } from "next/server";
import { isAdminEmail } from "@/lib/auth";
import { serverSupabase } from "@/lib/server/sns-db";
import { InvalidTokenError, verifyToken } from "@/lib/server/sns-publish";
import { PLATFORM_LABEL, type SnsPlatform } from "@/lib/sns";

/** 관리자가 붙여넣은 토큰을 확인한 뒤 DB 금고(Vault)에 저장 */
export async function POST(req: Request) {
  const access = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!access) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  const db = serverSupabase(access);
  const { data } = await db.auth.getUser(access);
  if (!isAdminEmail(data.user?.email)) return NextResponse.json({ error: "관리자만 연결할 수 있어요." }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { platform?: SnsPlatform; token?: string };
  const platform = body.platform;
  const token = body.token?.replace(/\s+/g, "") ?? "";
  if (!platform || !(platform in PLATFORM_LABEL) || !token) {
    return NextResponse.json({ error: "연결 코드를 붙여넣어 주세요." }, { status: 400 });
  }
  try {
    const { userId, username, expiresAt, renewable } = await verifyToken(platform, token);
    const { error } = await db.rpc("sns_connect", {
      p_platform: platform,
      p_user_id: userId,
      p_username: username,
      p_token: token,
      p_expires_at: expiresAt?.toISOString() ?? null,
      p_renewable: renewable,
    });
    if (error) throw new Error(error.message);
    return NextResponse.json({ username });
  } catch (e) {
    const error =
      e instanceof InvalidTokenError
        ? `${PLATFORM_LABEL[platform]} 연결 코드가 맞지 않아요. 전체를 빠짐없이 복사했는지, 다른 곳의 코드는 아닌지 확인해 주세요.`
        : e instanceof Error
          ? e.message
          : "연결하지 못했어요.";
    return NextResponse.json({ error }, { status: 400 });
  }
}
