import type { SnsMedia, SnsPlatform } from "@/lib/sns";

/**
 * Meta 공식 API 로 게시하기
 *
 * 순서: 사진·영상마다 준비물(container) 만들기 → 처리 끝날 때까지 기다리기 → 묶음 만들기 → 게시
 * 단계마다 준비물 id 를 저장(save)해서, 중간에 끊겨도 이어서 하고 두 번 올라가지 않게 한다.
 */

/**
 * 인스타 연결 방식은 두 가지다. 새로 만드는 앱은 통합 로그인(EAA 로 시작, graph.facebook.com)이고,
 * 예전 앱은 인스타 로그인(IGAA 로 시작, graph.instagram.com)이다. 게시 방법은 같다.
 */
const UNIFIED_BASE = process.env.SNS_UNIFIED_API ?? "https://graph.facebook.com/v26.0";
const isUnified = (platform: SnsPlatform, token: string) => platform === "instagram" && token.startsWith("EAA");
const baseFor = (platform: SnsPlatform, token: string) => (isUnified(platform, token) ? UNIFIED_BASE : API[platform].base);

const API: Record<SnsPlatform, { base: string; create: string; publish: string; status: string; refresh: string; grant: string }> = {
  instagram: {
    base: process.env.SNS_INSTAGRAM_API ?? "https://graph.instagram.com",
    create: "media",
    publish: "media_publish",
    status: "status_code,status",
    refresh: "refresh_access_token",
    grant: "ig_refresh_token",
  },
  threads: {
    base: process.env.SNS_THREADS_API ?? "https://graph.threads.net/v1.0",
    create: "threads",
    publish: "threads_publish",
    status: "status,error_message",
    refresh: "refresh_access_token",
    grant: "th_refresh_token",
  },
};

const THREADS_TOPIC = "국내여행";
const POLL_MS = Number(process.env.SNS_POLL_MS ?? 5000);

export interface Progress {
  items?: string[];
  container?: string;
  publishing_at?: string;
  fails?: number;
}

export interface Job {
  post_id: string;
  kind: string;
  media: SnsMedia[];
  platform: SnsPlatform;
  caption: string;
  progress: Progress;
  attempts: number;
  user_id: string | null;
  token: string | null;
}

/** 다시 해도 소용없는 오류 (사람이 봐야 함) */
export class SnsError extends Error {}
/** 토큰이 틀렸거나 만료됨 */
export class InvalidTokenError extends SnsError {}
/** 잠시 뒤 다시 하면 될 수 있는 오류 */
class RetryError extends Error {}

type GraphResult = Record<string, unknown> & { id?: string };

async function graph(
  platform: SnsPlatform,
  method: "GET" | "POST",
  path: string,
  params: Record<string, string>,
  token: string
): Promise<GraphResult> {
  const url = new URL(`${baseFor(platform, token)}/${path}`);
  const body = new URLSearchParams(params);
  if (method === "GET") url.search = body.toString();
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}` },
      body: method === "POST" ? body : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new RetryError("인스타·스레드 서버에 연결하지 못했어요.");
  }
  const json = (await res.json().catch(() => ({}))) as GraphResult & {
    error?: { code?: number; message?: string; error_user_msg?: string; is_transient?: boolean };
  };
  if (res.ok && !json.error) return json;
  const e = json.error ?? {};
  if (e.code === 190) throw new InvalidTokenError("계정 연결이 끊어졌어요. 'SNS 예약' 화면에서 다시 연결해 주세요.");
  if (e.code === 10 || e.code === 200) throw new SnsError("게시 권한이 없어요. 계정을 다시 연결하면서 게시 권한을 허용해 주세요.");
  const text = e.error_user_msg || e.message || `오류 ${res.status}`;
  if (e.is_transient || res.status >= 500 || e.code === 1 || e.code === 2) throw new RetryError(text);
  throw new SnsError(text);
}

type ContainerState = "waiting" | "ready" | "published";

async function containerState(job: Job, id: string): Promise<ContainerState> {
  const r = await graph(job.platform, "GET", id, { fields: API[job.platform].status }, job.token!);
  const s = job.platform === "instagram" ? r.status_code : r.status;
  if (s === "FINISHED") return "ready";
  if (s === "PUBLISHED") return "published";
  if (s === "ERROR") throw new SnsError(`사진·영상을 처리하지 못했어요. (${r.error_message ?? r.status ?? "이유 없음"})`);
  if (s === "EXPIRED") throw new SnsError("준비한 지 하루가 지나 만료됐어요. 다시 올리기를 눌러 주세요.");
  return "waiting";
}

function mediaUrl(origin: string, job: Job, index: number) {
  const ext = job.media[index].type === "video" ? "mp4" : "jpg";
  return `${origin}/api/sns/media/${job.post_id}/${job.platform}-${index}.${ext}`;
}

function mediaParams(origin: string, job: Job, index: number): Record<string, string> {
  const video = job.media[index].type === "video";
  const params: Record<string, string> = { [video ? "video_url" : "image_url"]: mediaUrl(origin, job, index) };
  // 인스타는 사진일 때 media_type 을 쓰지 않는다
  if (video || job.platform === "threads") params.media_type = video ? "VIDEO" : "IMAGE";
  return params;
}

function captionParams(job: Job): Record<string, string> {
  return job.platform === "instagram" ? { caption: job.caption } : { text: job.caption, topic_tag: THREADS_TOPIC };
}

export type Outcome =
  | { state: "posted"; permalink: string | null }
  | { state: "later"; progress: Progress }
  | { state: "failed"; error: string; progress: Progress };

/**
 * 하나 올리기. deadline 을 넘기면 "later" 로 돌려주고 다음 분에 이어서 한다.
 */
export async function publishJob(
  job: Job,
  origin: string,
  save: (p: Progress) => Promise<void>,
  deadline: number
): Promise<Outcome> {
  let progress: Progress = { ...job.progress };
  const update = async (patch: Progress) => {
    progress = { ...progress, ...patch };
    await save(progress);
  };
  const api = API[job.platform];

  try {
    if (!job.user_id || !job.token) throw new SnsError("계정이 연결돼 있지 않아요. 'SNS 예약' 화면에서 먼저 연결해 주세요.");
    if (job.attempts > 30) throw new SnsError("30번 확인해도 준비가 끝나지 않았어요. 다시 올리기를 눌러 주세요.");
    const { user_id: userId, token } = job;
    const create = async (params: Record<string, string>) => {
      const { id } = await graph(job.platform, "POST", `${userId}/${api.create}`, params, token);
      if (!id) throw new RetryError("준비물을 만들지 못했어요.");
      return id;
    };
    /** 준비가 끝날 때까지 기다린다. 시간이 다 되면 null */
    const waitFor = async (id: string): Promise<ContainerState | null> => {
      for (;;) {
        const s = await containerState(job, id);
        if (s !== "waiting") return s;
        if (Date.now() + POLL_MS > deadline) return null;
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    };

    if (!progress.container) {
      if (job.media.length === 1) {
        await update({ container: await create({ ...mediaParams(origin, job, 0), ...captionParams(job) }) });
      } else {
        for (let i = progress.items?.length ?? 0; i < job.media.length; i++) {
          if (Date.now() > deadline) return { state: "later", progress };
          const id = await create({ ...mediaParams(origin, job, i), is_carousel_item: "true" });
          await update({ items: [...(progress.items ?? []), id] });
        }
        for (const id of progress.items!) if (!(await waitFor(id))) return { state: "later", progress };
        const container = await create({
          media_type: "CAROUSEL",
          children: progress.items!.join(","),
          ...captionParams(job),
        });
        await update({ container });
      }
    }

    const state = await waitFor(progress.container!);
    if (!state) return { state: "later", progress };
    // 지난번에 게시까지 됐는데 답을 못 받은 경우: 다시 올리지 않는다
    if (state === "published") return { state: "posted", permalink: null };

    await update({ publishing_at: new Date().toISOString() });
    const { id: mediaId } = await graph(
      job.platform, "POST", `${userId}/${api.publish}`, { creation_id: progress.container! }, token
    );
    const link = mediaId
      ? await graph(job.platform, "GET", mediaId, { fields: "permalink" }, token).catch(() => null)
      : null;
    return { state: "posted", permalink: (link?.permalink as string) ?? null };
  } catch (e) {
    const error = e instanceof Error ? e.message : "알 수 없는 오류";
    const fails = (progress.fails ?? 0) + 1;
    if (e instanceof RetryError && fails < 4) return { state: "later", progress: { ...progress, fails } };
    // 준비물이 잘못된 것이면 다음에는 처음부터 새로 만든다. 단, 게시 명령을 보냈다면 남겨 둔다
    return { state: "failed", error, progress: progress.publishing_at ? { ...progress, fails: 0 } : {} };
  }
}

export interface VerifiedAccount {
  userId: string;
  username: string;
  /** null = 만료 없음 */
  expiresAt: Date | null;
  /** 매주 자동으로 연장할 수 있는지 */
  renewable: boolean;
}

/** 통합 로그인: /me 는 계정이 아니라 시스템 사용자라서, 연결된 인스타 계정을 따로 찾는다 */
async function verifyUnified(token: string): Promise<VerifiedAccount> {
  const r = await graph("instagram", "GET", "me/assigned_instagram_accounts", { fields: "id,username" }, token);
  const accounts = (r.data as { id: string; username?: string }[] | undefined) ?? [];
  if (!accounts.length) throw new SnsError("이 코드에 연결된 인스타 계정이 없어요. 코드를 만들 때 인스타 계정을 선택했는지 확인해 주세요.");
  if (accounts.length > 1) throw new SnsError("인스타 계정이 여러 개 연결돼 있어요. 올릴 계정 하나만 선택해서 코드를 다시 만들어 주세요.");
  const [{ id, username }] = accounts;
  await graph("instagram", "GET", `${id}/content_publishing_limit`, { fields: "quota_usage" }, token);
  const info = await graph("instagram", "GET", "debug_token", { input_token: token }, token).catch(() => null);
  const expires = Number((info?.data as { expires_at?: number } | undefined)?.expires_at ?? 0);
  return { userId: id, username: username ?? "", expiresAt: expires > 0 ? new Date(expires * 1000) : null, renewable: false };
}

/** 붙여넣은 토큰이 맞는지, 게시 권한이 있는지 확인하고 계정 정보를 돌려준다 */
export async function verifyToken(platform: SnsPlatform, token: string): Promise<VerifiedAccount> {
  if (isUnified(platform, token)) return verifyUnified(token);
  const me = await graph(
    platform, "GET", "me", { fields: platform === "instagram" ? "user_id,username" : "id,username" }, token
  );
  const userId = String((platform === "instagram" ? me.user_id : me.id) ?? "");
  if (!userId) throw new SnsError("계정 정보를 읽지 못했어요.");
  await graph(
    platform, "GET", `${userId}/${platform === "instagram" ? "content_publishing_limit" : "threads_publishing_limit"}`,
    { fields: "quota_usage" }, token
  );
  const expiresAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
  return { userId, username: String(me.username ?? ""), expiresAt, renewable: true };
}

/** 60일짜리 토큰을 새로 60일로 연장 */
export async function refreshToken(platform: SnsPlatform, token: string): Promise<{ token: string; expiresAt: Date }> {
  const api = API[platform];
  // 연장 주소에는 버전이 붙지 않는다
  const url = new URL(`${api.base.replace(/\/v[\d.]+$/, "")}/${api.refresh}`);
  url.search = new URLSearchParams({ grant_type: api.grant, access_token: token }).toString();
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!res.ok || !json.access_token) throw new SnsError("연결을 연장하지 못했어요. 만료 전에 다시 연결해 주세요.");
  return { token: json.access_token, expiresAt: new Date(Date.now() + (json.expires_in ?? 5_184_000) * 1000) };
}
