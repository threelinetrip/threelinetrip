import { serverSupabase } from "@/lib/server/sns-db";
import { makeCoverJpeg, makePhotoJpeg, makeVideoMp4 } from "@/lib/server/sns-media";
import type { SnsCover, SnsMedia, SnsPlatform } from "@/lib/sns";

export const maxDuration = 60;

/** 예: /api/sns/media/<게시물 번호>/instagram-0.jpg → 그 게시물의 첫 번째(표지) */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  const m = /^(instagram|threads)-(\d{1,2})\.(jpg|mp4)$/.exec(file);
  if (!m || !/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });

  const { data } = await serverSupabase().rpc("sns_media", { p_post_id: id });
  const post = data as { media: SnsMedia[]; cover: SnsCover | null } | null;
  const index = Number(m[2]);
  const item = post?.media[index];
  if (!item || (item.type === "video") !== (m[3] === "mp4")) return new Response("Not found", { status: 404 });

  const bytes =
    item.type === "video"
      ? await makeVideoMp4(item.url)
      : new Uint8Array(
          index === 0 && post.cover
            ? await makeCoverJpeg(item.url, post.cover)
            : await makePhotoJpeg(item.url, m[1] as SnsPlatform)
        );

  // 한 덩어리로 보내면 서버 응답 크기 제한(4.5MB)에 걸리므로 나눠서 흘려보낸다
  const CHUNK = 256 * 1024;
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + CHUNK));
      offset += CHUNK;
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": item.type === "video" ? "video/mp4" : "image/jpeg",
      "content-length": String(bytes.length),
      "cache-control": "no-store",
    },
  });
}
