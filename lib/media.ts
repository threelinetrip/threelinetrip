const VIDEO_EXTS = [".mp4", ".webm", ".mov", ".avi", ".mkv", ".m4v"];

/** URL이 동영상인지 확장자로 판단 */
export function isVideoUrl(url: string): boolean {
  const lower = url.toLowerCase().split("?")[0];
  return VIDEO_EXTS.some((ext) => lower.endsWith(ext));
}

/** OG·JSON-LD용 이미지 URL만 추림. 동영상과 data: URL은 외부 크롤러가 쓸 수 없어 제외 */
export function pickShareableImages(urls: string[]): string[] {
  return urls.filter((u) => /^https?:\/\//i.test(u) && !isVideoUrl(u));
}

/** 목록 카드용 작은 사진이 저장되는 Storage 폴더 */
export const THUMB_DIR = "thumb";
const STORAGE_MARKER = "/storage/v1/object/public/destinations/";

/** 저장 경로 → 작은 사진 경로 (예: 123-abc.webp → thumb/123-abc.webp) */
export function thumbPathFor(path: string): string {
  return `${THUMB_DIR}/${path.replace(/\.[^./]+$/, "")}.webp`;
}

/**
 * 원본 사진 주소 → 작은 사진 주소. Supabase 이미지가 아니거나 동영상이면 원본 주소 그대로.
 * 작은 사진이 아직 없을 수 있으니, 쓰는 쪽은 실패 시 원본으로 대신 보여줘야 한다.
 */
export function thumbUrlFor(url: string): string {
  if (!url || isVideoUrl(url)) return url;
  const idx = url.indexOf(STORAGE_MARKER);
  if (idx === -1) return url;
  const path = decodeURIComponent(url.slice(idx + STORAGE_MARKER.length).split("?")[0]);
  if (path.startsWith(`${THUMB_DIR}/`)) return url;
  return url.slice(0, idx + STORAGE_MARKER.length) + encodeURI(thumbPathFor(path));
}
