import { PLATFORM_LABEL, type SnsMedia, type SnsPlatform } from "@/lib/sns";

/**
 * 예약 서비스 Buffer 의 공식 API 로 게시하기 (https://developers.buffer.com)
 *
 * 순서: 사진·영상 넘기기 → Buffer 가 다 받을 때까지 기다리기 → 바로 게시 요청 → 결과 확인
 * 단계마다 번호를 저장(save)해서, 중간에 끊겨도 이어서 하고 두 번 올라가지 않게 한다.
 */

const API_URL = process.env.SNS_BUFFER_API ?? "https://api.buffer.com";
const UPLOAD_URL = process.env.SNS_BUFFER_UPLOADS ?? "https://uploads.buffer.com";
const POLL_MS = Number(process.env.SNS_POLL_MS ?? 5000);
const THREADS_TOPIC = "국내여행";
const MAX_ATTEMPTS = 30;

export interface Progress {
  /** Buffer 에 넘긴 사진·영상 번호 (media 순서대로) */
  assets?: string[];
  /** 게시 요청을 보낸 시각. 답을 못 받았으면 이때 뒤에 만들어진 게시물이 있는지부터 찾는다 */
  publishing_at?: string;
  buffer_post?: string;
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
  /** "조직 번호:채널 번호" */
  user_id: string | null;
  token: string | null;
}

/** 다시 해도 소용없는 오류 (사람이 봐야 함) */
export class SnsError extends Error {}
/** 연결 키가 틀렸거나 만료됨 */
export class InvalidTokenError extends SnsError {}
/** Buffer 가 게시물을 만들지 않은 것이 확실한 오류. 다음에는 처음부터 다시 한다 */
class NotPostedError extends SnsError {}
/** 잠시 뒤 다시 하면 될 수 있는 오류 */
class RetryError extends Error {}

async function request(url: string, token: string, body: unknown, headers: Record<string, string> = {}) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new RetryError("Buffer 에 연결하지 못했어요.");
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.status === 401) throw new InvalidTokenError("Buffer 연결이 끊어졌어요. 'SNS 예약' 화면에서 새 키로 다시 연결해 주세요.");
  if (res.status === 429 || res.status >= 500 || !json) throw new RetryError(`Buffer 가 잠시 응답하지 않아요. (${res.status})`);
  return { status: res.status, json };
}

async function gql<T>(token: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const { status, json } = await request(API_URL, token, { query, variables });
  const error = (json.errors as { message?: string; extensions?: { code?: string } }[] | undefined)?.[0];
  if (!error && json.data) return json.data as T;
  const code = error?.extensions?.code;
  if (code === "UNAUTHORIZED") throw new InvalidTokenError("Buffer 연결이 끊어졌어요. 'SNS 예약' 화면에서 새 키로 다시 연결해 주세요.");
  if (code === "FORBIDDEN") throw new SnsError("Buffer 키에 권한이 부족해요. 권한을 모두 켠 키로 다시 연결해 주세요.");
  if (code === "UNEXPECTED" || code === "RATE_LIMIT_EXCEEDED") throw new RetryError("Buffer 가 잠시 응답하지 않아요.");
  throw new SnsError(`Buffer 오류: ${error?.message ?? status}`);
}

/** 사진·영상 주소를 알려 주면 Buffer 가 가져간다. 다 받기 전에도 번호를 준다 */
async function uploadAsset(token: string, organizationId: string, url: string): Promise<string> {
  const { status, json } = await request(
    `${UPLOAD_URL}/uploads/url`,
    token,
    { url, metadata: { filename: url.split("/").pop(), organizationId } },
    { prefer: "wait=2" }
  );
  if (typeof json.id === "string") return json.id;
  throw new SnsError(`Buffer 가 사진·영상을 가져가지 못했어요. (${json.error ?? status})`);
}

/** 모두 받았으면 true, 아직이면 false */
async function assetsReady(token: string, organizationId: string, ids: string[]): Promise<boolean> {
  const { assets } = await gql<{ assets: { edges: { node: { id: string; status: string } }[] } }>(
    token,
    `query Assets($input: AssetsInput!) { assets(input: $input) { edges { node { id status } } } }`,
    { input: { organizationId, ids } }
  );
  const status = new Map(assets.edges.map(({ node }) => [node.id, node.status]));
  ids.forEach((id, i) => {
    if (status.get(id) === "failed") throw new SnsError(`Buffer 가 ${i + 1}번째 사진·영상을 처리하지 못했어요.`);
  });
  return ids.every((id) => status.get(id) === "ready");
}

async function createPost(token: string, channelId: string, job: Job, assets: string[]): Promise<string> {
  const { createPost: result } = await gql<{ createPost: { post?: { id: string }; message?: string } }>(
    token,
    `mutation CreatePost($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess { post { id } }
        ... on MutationError { message }
      }
    }`,
    {
      input: {
        channelId,
        text: job.caption,
        schedulingType: "automatic",
        mode: "shareNow",
        assets: assets.map((id, i) => ({ [job.media[i].type]: { id } })),
        metadata:
          job.platform === "instagram"
            ? { instagram: { type: "post", shouldShareToFeed: true } }
            : { threads: { topic: THREADS_TOPIC } },
      },
    }
  );
  if (!result.post) throw new NotPostedError(`Buffer 가 게시물을 받지 않았어요. (${result.message ?? "이유 없음"})`);
  return result.post.id;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** 게시 요청의 답을 못 받았을 때, 실제로는 만들어졌는지 찾는다 */
async function findPost(token: string, organizationId: string, channelId: string, job: Job, since: string) {
  // 서버끼리 시계가 조금 다를 수 있어 1분 앞부터 본다
  const startDate = new Date(new Date(since).getTime() - 60_000).toISOString();
  const { posts } = await gql<{ posts: { edges: { node: { id: string; text: string } }[] | null } }>(
    token,
    `query Posts($input: PostsInput!) { posts(first: 50, input: $input) { edges { node { id text } } } }`,
    { input: { organizationId, filter: { channelIds: [channelId], startDate } } }
  );
  return posts.edges?.find(({ node }) => oneLine(node.text) === oneLine(job.caption))?.node.id;
}

/** 올라갔으면 주소를, 아직이면 null 을 돌려준다 */
async function postResult(token: string, id: string): Promise<{ permalink: string | null } | null> {
  const { post } = await gql<{
    post: { status: string; externalLink: string | null; error: { message: string } | null };
  }>(token, `query Post($input: PostInput!) { post(input: $input) { status externalLink error { message } } }`, { input: { id } });
  if (post.status === "sent") return { permalink: post.externalLink };
  if (post.status === "error") throw new NotPostedError(post.error?.message ?? "Buffer 가 올리지 못했어요.");
  if (post.status === "draft" || post.status === "needs_approval") {
    throw new SnsError("Buffer 에 임시 저장만 됐어요. Buffer 에서 확인해 주세요.");
  }
  return null;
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
  /** 끝날 때까지 되풀이해 확인한다. 시간이 다 되면 null */
  const waitFor = async <T>(check: () => Promise<T | null | false>): Promise<T | null> => {
    for (;;) {
      const result = await check();
      if (result) return result;
      if (Date.now() + POLL_MS > deadline) return null;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  };

  try {
    const [organizationId, channelId] = job.user_id?.split(":") ?? [];
    if (!job.token || !channelId) throw new SnsError("계정이 연결돼 있지 않아요. 'SNS 예약' 화면에서 먼저 연결해 주세요.");
    if (job.attempts > MAX_ATTEMPTS) throw new SnsError("30번 확인해도 끝나지 않았어요. 다시 올리기를 눌러 주세요.");
    const { token } = job;

    if (!progress.buffer_post && progress.publishing_at) {
      const id = await findPost(token, organizationId, channelId, job, progress.publishing_at);
      if (id) await update({ buffer_post: id });
    }

    if (!progress.buffer_post) {
      for (let i = progress.assets?.length ?? 0; i < job.media.length; i++) {
        if (Date.now() > deadline) return { state: "later", progress };
        const ext = job.media[i].type === "video" ? "mp4" : "jpg";
        const id = await uploadAsset(token, organizationId, `${origin}/api/sns/media/${job.post_id}/${job.platform}-${i}.${ext}`);
        await update({ assets: [...(progress.assets ?? []), id] });
      }
      const assets = progress.assets!;
      if (!(await waitFor(() => assetsReady(token, organizationId, assets)))) return { state: "later", progress };

      await update({ publishing_at: new Date().toISOString() });
      await update({ buffer_post: await createPost(token, channelId, job, assets) });
    }

    const result = await waitFor(() => postResult(token, progress.buffer_post!));
    return result ? { state: "posted", ...result } : { state: "later", progress };
  } catch (e) {
    const error = e instanceof Error ? e.message : "알 수 없는 오류";
    const fails = (progress.fails ?? 0) + 1;
    if (e instanceof RetryError && fails < 4) return { state: "later", progress: { ...progress, fails } };
    // 올라갔을 수도 있으면 번호를 남겨 두고, 아니면 다음에는 처음부터 새로 한다
    const maybePosted = progress.publishing_at && !(e instanceof NotPostedError);
    return { state: "failed", error, progress: maybePosted ? { ...progress, fails: 0 } : {} };
  }
}

export interface BufferAccount {
  platform: SnsPlatform;
  /** "조직 번호:채널 번호" */
  userId: string;
  username: string;
}

type Channel = { id: string; name: string; service: string; isDisconnected: boolean; isLocked: boolean };

/** 붙여넣은 키가 맞는지 확인하고, 그 키로 올릴 수 있는 인스타·스레드 계정을 찾는다 */
export async function findAccounts(token: string): Promise<BufferAccount[]> {
  const { account } = await gql<{ account: { organizations: { id: string }[] } }>(
    token,
    `query { account { organizations { id } } }`
  );
  const found: BufferAccount[] = [];
  for (const { id: organizationId } of account.organizations) {
    const { channels } = await gql<{ channels: Channel[] }>(
      token,
      `query Channels($input: ChannelsInput!) { channels(input: $input) { id name service isDisconnected isLocked } }`,
      { input: { organizationId } }
    );
    for (const c of channels) {
      if (!(c.service in PLATFORM_LABEL) || c.isDisconnected || c.isLocked) continue;
      found.push({ platform: c.service as SnsPlatform, userId: `${organizationId}:${c.id}`, username: c.name });
    }
  }
  if (!found.length) throw new SnsError("Buffer 에 연결된 인스타·스레드가 없어요. Buffer 에서 채널을 먼저 연결한 뒤 다시 눌러 주세요.");
  for (const p of Object.keys(PLATFORM_LABEL) as SnsPlatform[]) {
    if (found.filter((a) => a.platform === p).length > 1) {
      throw new SnsError(`Buffer 에 ${PLATFORM_LABEL[p]} 계정이 여러 개예요. 올릴 계정 하나만 남기고 다시 눌러 주세요.`);
    }
  }
  return found;
}
