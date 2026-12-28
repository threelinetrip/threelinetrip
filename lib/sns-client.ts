import { supabase } from "@/lib/supabase";
import type { SnsAccount, SnsCover, SnsMedia, SnsPlatform, SnsPost, SnsTarget } from "@/lib/sns";

/** 관리자 화면에서 쓰는 예약 불러오기·저장 */

type PostRow = {
  id: string;
  destination_id: string | null;
  title: string;
  media: SnsMedia[];
  cover: SnsCover | null;
  scheduled_at: string;
  sns_targets: (Omit<SnsTarget, "postedAt"> & { posted_at: string | null })[];
};

export async function fetchSnsPosts(destinationId?: string): Promise<SnsPost[]> {
  let query = supabase
    .from("sns_posts")
    .select("id,destination_id,title,media,cover,scheduled_at,sns_targets(platform,caption,status,error,permalink,posted_at)")
    .order("scheduled_at", { ascending: false });
  if (destinationId) query = query.eq("destination_id", destinationId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data as unknown as PostRow[]).map((r) => ({
    id: r.id,
    destinationId: r.destination_id,
    title: r.title,
    media: r.media,
    cover: r.cover,
    scheduledAt: r.scheduled_at,
    targets: r.sns_targets
      .map(({ posted_at, ...t }) => ({ ...t, postedAt: posted_at }))
      .sort((a, b) => a.platform.localeCompare(b.platform)),
  }));
}

export async function fetchSnsAccounts(): Promise<SnsAccount[]> {
  const { data, error } = await supabase.rpc("sns_account_status");
  if (error) throw new Error(error.message);
  return (data as { platform: SnsPlatform; username: string; expires_at: string | null; renewable: boolean; error: string | null }[]).map((a) => ({
    platform: a.platform,
    username: a.username,
    expiresAt: a.expires_at,
    renewable: a.renewable,
    error: a.error,
  }));
}

async function call(fn: string, args: Record<string, unknown>) {
  const { error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
}

export function saveSnsPost(input: {
  id?: string;
  destinationId: string;
  title: string;
  media: SnsMedia[];
  cover: SnsCover;
  scheduledAt: Date;
  targets: Partial<Record<SnsPlatform, string>>;
}) {
  return call("sns_save_post", {
    p: {
      id: input.id,
      destination_id: input.destinationId,
      title: input.title,
      media: input.media,
      cover: input.cover,
      scheduled_at: input.scheduledAt.toISOString(),
      targets: input.targets,
    },
  });
}

export const cancelSnsPost = (id: string) => call("sns_cancel_post", { p_id: id });
export const retrySnsTarget = (id: string, platform: SnsPlatform) =>
  call("sns_retry_target", { p_id: id, p_platform: platform });
export const markSnsPosted = (destinationId: string, platforms: SnsPlatform[]) =>
  call("sns_mark_posted", { p_destination_id: destinationId, p_platforms: platforms });

/** 연결 코드(토큰)를 서버로 보내 확인·저장. 계정 이름을 돌려준다 */
export async function connectSnsAccount(platform: SnsPlatform, token: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch("/api/sns/connect", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify({ platform, token }),
  });
  const json = (await res.json().catch(() => ({}))) as { username?: string; error?: string };
  if (!res.ok) throw new Error(json.error ?? "연결하지 못했어요.");
  return json.username ?? "";
}
