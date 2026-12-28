import { NextResponse } from "next/server";
import { isAdminEmail } from "@/lib/auth";
import { serverSupabase } from "@/lib/server/sns-db";
import { findAccounts, InvalidTokenError } from "@/lib/server/sns-publish";
import { KEY_DAYS } from "@/lib/sns";

/** 관리자가 붙여넣은 Buffer 키를 확인한 뒤, 찾은 계정마다 DB 금고(Vault)에 저장 */
export async function POST(req: Request) {
  const access = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!access) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  const db = serverSupabase(access);
  const { data } = await db.auth.getUser(access);
  if (!isAdminEmail(data.user?.email)) return NextResponse.json({ error: "관리자만 연결할 수 있어요." }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { token?: string; days?: number };
  const token = body.token?.replace(/\s+/g, "") ?? "";
  if (!token) return NextResponse.json({ error: "연결 키를 붙여넣어 주세요." }, { status: 400 });
  if (!KEY_DAYS.some((d) => d === body.days)) {
    return NextResponse.json({ error: "키 사용 기간을 골라 주세요." }, { status: 400 });
  }
  try {
    const accounts = await findAccounts(token);
    const expiresAt = new Date(Date.now() + body.days! * 86_400_000).toISOString();
    for (const a of accounts) {
      const { error } = await db.rpc("sns_connect", {
        p_platform: a.platform,
        p_user_id: a.userId,
        p_username: a.username,
        p_token: token,
        p_expires_at: expiresAt,
        p_renewable: false,
      });
      if (error) throw new Error(error.message);
    }
    return NextResponse.json({ platforms: accounts.map((a) => a.platform) });
  } catch (e) {
    const error =
      e instanceof InvalidTokenError
        ? "연결 키가 맞지 않아요. 전체를 빠짐없이 복사했는지, 기간이 지난 키는 아닌지 확인해 주세요."
        : e instanceof Error
          ? e.message
          : "연결하지 못했어요.";
    return NextResponse.json({ error }, { status: 400 });
  }
}
