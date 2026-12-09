/**
 * 브라우저에서 이미지를 줄여 업로드 용량을 낮추는 유틸 (서버 비용 0원)
 * - 가로·세로 중 긴 변을 MAX_EDGE 이하로 축소
 * - 기본은 WebP(품질 0.82)로 저장, jpg/jpeg 경로를 덮어쓸 때는 JPEG 유지
 * - GIF·SVG·동영상은 건드리지 않음
 */

/** 긴 변 최대 크기(px). 모바일·데스크톱 모두에서 충분한 해상도 */
export const MAX_EDGE = 1600;
/** 품질 (0~1). 0.8 미만으로 내리면 풍경 사진 디테일이 눈에 띄게 뭉개짐 */
export const QUALITY = 0.82;
/** 이 크기 이하이고 해상도도 MAX_EDGE 이하면 다시 압축하지 않음 */
export const SKIP_BYTES = 500 * 1024;

export type CompressTarget = "webp" | "jpeg";

export interface CompressResult {
  blob: Blob;
  /** 결과 MIME 타입 */
  type: string;
  width: number;
  height: number;
  /** 압축 없이 원본을 그대로 쓰는 경우 true */
  skipped: boolean;
}

/** 압축 대상 파일인지 (이미지 중 GIF·SVG 제외) */
export function isCompressibleImage(type: string): boolean {
  return /^image\/(jpeg|png|webp|bmp|heic|heif)$/i.test(type);
}

async function loadBitmap(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      // 스마트폰 사진의 회전(EXIF) 정보를 반영해 읽음
      return await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch {
      // 일부 브라우저는 옵션 미지원 → 아래 폴백
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new window.Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("이미지를 읽을 수 없습니다."));
      img.src = url;
    });
  } finally {
    // img.onload 이후에는 해제해도 이미 디코딩된 상태
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * 이미지 Blob을 줄여서 반환
 * - 이미 충분히 작으면 원본을 그대로 반환(skipped: true)
 * - 압축 결과가 원본보다 크면 원본을 그대로 반환
 * - 실패하면 예외 대신 원본을 반환해 업로드 흐름이 끊기지 않게 함
 */
export async function compressImage(
  blob: Blob,
  target: CompressTarget = "webp"
): Promise<CompressResult> {
  const fallback = (w = 0, h = 0): CompressResult => ({
    blob,
    type: blob.type,
    width: w,
    height: h,
    skipped: true,
  });

  try {
    const bitmap = await loadBitmap(blob);
    const srcW = "naturalWidth" in bitmap ? bitmap.naturalWidth : bitmap.width;
    const srcH = "naturalHeight" in bitmap ? bitmap.naturalHeight : bitmap.height;
    if (!srcW || !srcH) return fallback();

    const longEdge = Math.max(srcW, srcH);
    if (blob.size <= SKIP_BYTES && longEdge <= MAX_EDGE) {
      if ("close" in bitmap) bitmap.close();
      return fallback(srcW, srcH);
    }

    const scale = longEdge > MAX_EDGE ? MAX_EDGE / longEdge : 1;
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return fallback(srcW, srcH);

    // JPEG는 투명도가 없어 검은 배경이 되므로 흰색으로 먼저 채움
    if (target === "jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, w, h);
    if ("close" in bitmap) bitmap.close();

    const mime = target === "jpeg" ? "image/jpeg" : "image/webp";
    const out = await canvasToBlob(canvas, mime, QUALITY);
    // toBlob이 WebP를 지원하지 않으면 PNG로 돌아오므로 타입을 확인
    if (!out || out.type !== mime || out.size >= blob.size) return fallback(srcW, srcH);

    return { blob: out, type: mime, width: w, height: h, skipped: false };
  } catch {
    return fallback();
  }
}

/** 파일명 확장자를 결과 MIME에 맞게 교체 */
export function extensionFor(type: string, fallbackExt: string): string {
  if (type === "image/webp") return "webp";
  if (type === "image/jpeg") return "jpg";
  return fallbackExt;
}

/** 목록 카드용 작은 사진: 긴 변 THUMB_EDGE(px), WebP. 카드는 최대 약 360px 폭이라 고해상도 화면(2배)까지 충분 */
export const THUMB_EDGE = 720;
const THUMB_QUALITY = 0.75;

/** 카드용 작은 사진 만들기. 실패하면 null (호출하는 쪽은 원본 사진으로 대신 보여줌) */
export async function makeThumbnail(blob: Blob): Promise<Blob | null> {
  try {
    const bitmap = await loadBitmap(blob);
    const srcW = "naturalWidth" in bitmap ? bitmap.naturalWidth : bitmap.width;
    const srcH = "naturalHeight" in bitmap ? bitmap.naturalHeight : bitmap.height;
    if (!srcW || !srcH) return null;
    const scale = Math.min(1, THUMB_EDGE / Math.max(srcW, srcH));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, w, h);
    if ("close" in bitmap) bitmap.close();
    const out = await canvasToBlob(canvas, "image/webp", THUMB_QUALITY);
    return out && out.type === "image/webp" ? out : null;
  } catch {
    return null;
  }
}
