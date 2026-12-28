import { after, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/server/sns-db";
import { publishJob, type Job } from "@/lib/server/sns-publish";

export const maxDuration = 60;

/** 한 번 불릴 때 일하는 시간. 남은 것은 다음 분에 이어서 한다 (서버 한도 60초, DB 잠금 3분보다 짧아야 함) */
const WORK_MS = 35_000;

/**
 * DB 의 매분 확인이 시간이 된 예약을 발견했을 때 부른다.
 * 바로 답하고, 게시는 응답 뒤에 이어서 한다.
 */
export async function POST(req: Request) {
  const secret = req.headers.get("x-sns-secret");
  if (!secret) return NextResponse.json({ ok: false }, { status: 401 });
  const db = serverSupabase();
  const claim = async () => {
    const { data, error } = await db.rpc("sns_worker_claim", { p_secret: secret });
    if (error) throw error;
    return data as Job | null;
  };

  let first: Job | null;
  try {
    first = await claim();
  } catch {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  if (!first) return NextResponse.json({ ok: true, working: false });

  const origin = new URL(req.url).origin;
  after(async () => {
    const deadline = Date.now() + WORK_MS;
    let job: Job | null = first;
    while (job) {
      const current: Job = job;
      const write = async (p: Record<string, unknown>) => {
        const { error } = await db.rpc("sns_worker_update", {
          p_secret: secret, p_post_id: current.post_id, p_platform: current.platform, p,
        });
        if (error) throw new Error(`상태를 저장하지 못했어요: ${error.message}`);
      };
      const result = await publishJob(current, origin, (progress) => write({ progress }), deadline);
      if (result.state === "posted") await write({ status: "posted", permalink: result.permalink, error: null });
      else if (result.state === "failed") {
        console.error("[sns] 게시 실패", current.post_id, current.platform, result.error);
        await write({ status: "failed", error: result.error, progress: result.progress });
      } else await write({ progress: result.progress, release: true });
      // 미룬 것을 바로 다시 집지 않도록, 끝난 경우에만 다음 것으로 넘어간다
      job = result.state !== "later" && Date.now() < deadline - 10_000 ? await claim() : null;
    }
  });
  return NextResponse.json({ ok: true, working: true });
}
