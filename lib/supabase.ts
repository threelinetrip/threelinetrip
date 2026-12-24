import { createClient } from "@supabase/supabase-js";
import type { Destination, Tag } from "@/lib/db/schema";
import { isAdminEmail } from "@/lib/auth";
import {
  applyNoTrackParam,
  getUtmSource,
  isDeviceExcluded,
  isLikelyBot,
  isRecentRepeat,
  markDeviceExcluded,
} from "@/lib/tracking";
import { compressImage, extensionFor, isCompressibleImage, makeThumbnail } from "@/lib/image-compress";
import { thumbPathFor } from "@/lib/media";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const BUCKET = "destinations";

/** Supabase 에러 객체 → 사람이 읽을 수 있는 문자열 변환 */
function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    const parts: string[] = [];
    if (e.message) parts.push(String(e.message));
    if (e.code) parts.push(`코드: ${e.code}`);
    if (e.details) parts.push(`상세: ${e.details}`);
    if (e.hint) parts.push(`힌트: ${e.hint}`);
    if (parts.length) return parts.join(" | ");
    return JSON.stringify(err);
  }
  return String(err);
}

/**
 * image_credit 컬럼 → string[] 변환 (모든 형식 안전 처리)
 * - null / undefined           → []
 * - 단일 문자열 "출처명"         → ["출처명"]
 * - string[]                   → 그대로
 * - [{url, credit}] 객체 배열   → credit 값만 추출
 * - 기타 예상치 못한 형식        → []
 */
function parseImageCredits(raw: unknown): string[] {
  try {
    if (raw === null || raw === undefined) return [];

    // 단일 문자열 → 배열로 감싸기
    if (typeof raw === "string") {
      return raw.trim() ? [raw.trim()] : [];
    }

    if (!Array.isArray(raw)) return [];
    if (raw.length === 0) return [];

    const first = raw[0];

    // [{url, credit}] 객체 배열 (jsonb 정상 포맷)
    if (first !== null && typeof first === "object") {
      return (raw as { url?: unknown; credit?: unknown }[]).map((item) => {
        if (!item || typeof item !== "object") return "";
        const credit = (item as Record<string, unknown>).credit;
        return typeof credit === "string" ? credit : String(credit ?? "");
      });
    }

    // string[] (구버전 또는 직접 배열)
    if (typeof first === "string") {
      return (raw as unknown[]).map((v) => (typeof v === "string" ? v : String(v ?? "")));
    }

    return [];
  } catch {
    return [];
  }
}

/**
 * tags 컬럼 → Tag[] 변환 (신버전 jsonb + 구버전 text[] 모두 안전 처리)
 */
function parseTags(raw: unknown): Tag[] {
  try {
    if (!Array.isArray(raw) || raw.length === 0) return [];

    const result: Tag[] = [];
    for (const item of raw) {
      if (item === null || item === undefined) continue;

      // 신버전: {name, color} 객체
      if (typeof item === "object" && "name" in (item as object)) {
        const t = item as { name?: unknown; color?: unknown };
        const name = String(t.name ?? "").trim();
        if (!name) continue;
        result.push({ name, color: String(t.color ?? "") });
        continue;
      }

      // 구버전 폴백: 단순 string
      if (typeof item === "string" && item.trim()) {
        result.push({ name: item.trim(), color: "" });
      }
    }
    return result;
  } catch {
    return [];
  }
}

/**
 * DB 컬럼(snake_case) → 앱 타입(camelCase) 변환
 * - 전체를 try-catch 로 감싸 파싱 오류가 앱을 죽이지 않도록 처리
 */
export function toDestination(row: Record<string, unknown>): Destination {
  try {
    if (process.env.NODE_ENV === "development") {
      console.log("[toDestination] raw row:", {
        id: row.id,
        title: row.title,
        image_credit: row.image_credit,
        tags: row.tags,
        image_urls: Array.isArray(row.image_urls) ? `[${(row.image_urls as unknown[]).length}개]` : row.image_urls,
      });
    }

    const rawUrls = row.image_urls;
    const imageUrls: string[] = Array.isArray(rawUrls)
      ? (rawUrls as unknown[]).map((u) => String(u ?? "")).filter(Boolean)
      : [];

    const rawCredits = parseImageCredits(row.image_credit);
    // 모두 빈 문자열이면 출처 없음 → undefined
    const imageCredits =
      rawCredits.length > 0 && rawCredits.some((c) => c.trim().length > 0)
        ? rawCredits
        : undefined;

    return {
      id:       String(row.id ?? ""),
      title:    String(row.title ?? ""),
      sido:     String(row.sido ?? ""),
      sigungu:  String(row.sigungu ?? ""),
      address:  String(row.address ?? ""),
      summary:  String(row.summary ?? ""),
      rating:   Number(row.rating ?? 0),
      imageUrls,
      imageCredits,
      tags:      parseTags(row.tags),
      viewCount: Number(row.view_count ?? 0),
      shareCount: Number(row.share_count ?? 0),
      createdAt: row.created_at ? String(row.created_at) : undefined,
      updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    };
  } catch (err) {
    console.error("[toDestination] 파싱 오류, 빈 객체 반환:", err, "\nrow:", row);
    // 최소한의 안전한 값 반환 (앱 크래시 방지)
    return {
      id:         String(row?.id ?? "error"),
      title:      String(row?.title ?? ""),
      sido:       String(row?.sido ?? ""),
      sigungu:    String(row?.sigungu ?? ""),
      address:    String(row?.address ?? ""),
      summary:    String(row?.summary ?? ""),
      rating:     0,
      imageUrls:  [],
      imageCredits: undefined,
      tags:       [],
      viewCount:  0,
      shareCount: 0,
    };
  }
}

/** 앱 타입(camelCase) → DB 컬럼(snake_case) 변환 */
export function toDbRow(
  data: Omit<Destination, "id" | "viewCount" | "shareCount" | "createdAt" | "updatedAt">
) {
  const safeUrls    = Array.isArray(data.imageUrls)    ? data.imageUrls    : [];
  const safeCredits = Array.isArray(data.imageCredits) ? data.imageCredits : [];
  const safeTags    = Array.isArray(data.tags)          ? data.tags          : [];

  return {
    title:   String(data.title   ?? ""),
    sido:    String(data.sido    ?? ""),
    sigungu: String(data.sigungu ?? ""),
    address: String(data.address ?? ""),
    summary: String(data.summary ?? ""),
    rating:  Number(data.rating  ?? 0),
    image_urls: safeUrls,
    // [{url, credit}] 객체 배열로 저장 — imageUrls 순서 기준
    image_credit: safeUrls.map((url, i) => ({
      url,
      credit: String(safeCredits[i] ?? "").trim(),
    })),
    // tags jsonb: [{name, color}] 객체 배열로 저장
    tags: safeTags
      .filter((t) => t && typeof t.name === "string" && t.name.trim())
      .map((t) => ({ name: t.name.trim(), color: String(t.color ?? "") })),
  };
}

// ─────────────────────────────────────────────
// 큰 파일 업로드 (Supabase 재개 가능 업로드, TUS 프로토콜)
// ─────────────────────────────────────────────
/** 이 크기보다 크면 나눠서 올림 (Supabase 권장 기준 6MB) */
const RESUMABLE_THRESHOLD = 6 * 1024 * 1024;
/** Supabase가 요구하는 조각 크기 — 반드시 6MB */
const TUS_CHUNK = 6 * 1024 * 1024;
/**
 * 앱에서 막는 최대 크기. Supabase 대시보드 Storage → Settings의
 * "Upload file size limit" 값과 맞춰 둘 것 (대시보드 값이 더 작으면 그쪽이 우선 적용됨)
 */
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

function toMB(bytes: number) {
  return (bytes / 1048576).toFixed(1);
}

function b64(v: string) {
  return btoa(unescape(encodeURIComponent(v)));
}

async function uploadResumable(
  path: string,
  body: Blob,
  contentType: string,
  cacheControl: string,
  onBytes?: (uploadedBytes: number) => void
) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token ?? supabaseAnonKey;
  const endpoint = `${supabaseUrl}/storage/v1/upload/resumable`;
  const auth = {
    authorization: `Bearer ${token}`,
    apikey: supabaseAnonKey,
    "Tus-Resumable": "1.0.0",
  };

  const fail = async (step: string, res: Response) => {
    let detail = "";
    try { detail = await res.text(); } catch { /* 무시 */ }
    if (res.status === 413 || /maximum allowed size|too large/i.test(detail)) {
      throw new Error(
        `[파일이 너무 큼] ${toMB(body.size)}MB — Supabase 업로드 한도를 넘었습니다.\n` +
          `Supabase 대시보드 Storage → Settings에서 업로드 한도를 올리거나 더 작은 파일로 올려 주세요.`
      );
    }
    throw new Error(`[Storage 업로드 실패] ${step} ${res.status} ${detail}`.trim());
  };

  // 1) 업로드 생성
  const create = await fetch(endpoint, {
    method: "POST",
    headers: {
      ...auth,
      "Upload-Length": String(body.size),
      "Upload-Metadata": [
        `bucketName ${b64(BUCKET)}`,
        `objectName ${b64(path)}`,
        `contentType ${b64(contentType)}`,
        `cacheControl ${b64(cacheControl)}`,
      ].join(","),
    },
  });
  if (!create.ok) await fail("생성", create);
  const location = create.headers.get("Location");
  if (!location) throw new Error("[Storage 업로드 실패] 업로드 주소를 받지 못했습니다.");
  const uploadUrl = new URL(location, endpoint).toString();

  // 2) 6MB씩 전송, 실패한 조각은 서버의 현재 위치를 확인해 최대 5번 다시 시도
  let offset = 0;
  let attempt = 0; // 파일 전체 기준 재시도 횟수
  while (offset < body.size) {
    const chunk = body.slice(offset, offset + TUS_CHUNK);
    for (;;) {
      try {
        const res = await fetch(uploadUrl, {
          method: "PATCH",
          headers: {
            ...auth,
            "Upload-Offset": String(offset),
            "Content-Type": "application/offset+octet-stream",
          },
          body: chunk,
        });
        if (!res.ok) await fail("전송", res);
        offset = Number(res.headers.get("Upload-Offset") ?? offset + chunk.size);
        onBytes?.(offset);
        break;
      } catch (err) {
        attempt += 1;
        if (attempt > 5 || (err instanceof Error && err.message.startsWith("[파일이 너무 큼]"))) {
          throw err instanceof Error && err.message.startsWith("[")
            ? err
            : new Error(`[Storage 업로드 실패] 네트워크가 끊겼습니다 (${toMB(offset)}MB까지 전송됨). 와이파이 등 안정된 연결에서 다시 시도해 주세요.`);
        }
        await new Promise((r) => setTimeout(r, 1000 * attempt));
        try {
          const head = await fetch(uploadUrl, { method: "HEAD", headers: auth });
          const serverOffset = head.headers.get("Upload-Offset");
          if (head.ok && serverOffset !== null) {
            offset = Number(serverOffset);
            break; // 서버 기준 위치부터 다음 조각 이어서 전송
          }
        } catch { /* 다음 재시도 */ }
      }
    }
  }
}

/**
 * 고른 파일을 지금 읽을 수 있는지 확인
 * - 폰에서는 고른 뒤에 파일이 바뀌거나 옮겨지면 읽을 수 없게 되는데,
 *   그대로 올리면 브라우저가 네트워크 오류와 똑같은 "Failed to fetch"로만 알려 준다
 */
async function assertReadable(file: File) {
  try {
    await file.slice(0, 1).arrayBuffer();
  } catch {
    throw new Error(
      "[파일을 읽을 수 없음] 폰에서 이 파일을 더 이상 읽을 수 없습니다.\n" +
        "목록에서 X로 지우고 다시 골라 주세요."
    );
  }
}

/**
 * Storage에 파일 한 개 업로드 → 공개 URL 반환
 * - 이미지는 업로드 전에 브라우저에서 긴 변 1600px·WebP로 줄여 올림 (방문자가 늘어도 전송량 부담 감소)
 * - 압축 실패·GIF·동영상은 원본 그대로 업로드
 * - 파일명이 매번 달라 캐시가 안전하므로 1년 캐시를 지정
 */
export async function uploadFile(
  file: File,
  onBytes?: (uploadedBytes: number) => void
): Promise<string> {
  await assertReadable(file);

  let body: Blob = file;
  let contentType = file.type || "application/octet-stream";
  let ext = file.name.split(".").pop() ?? "bin";

  if (isCompressibleImage(file.type)) {
    const result = await compressImage(file, "webp");
    if (!result.skipped) {
      body = result.blob;
      contentType = result.type;
      ext = extensionFor(result.type, ext);
    }
  }

  if (body.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `[파일이 너무 큼] ${file.name} (${toMB(body.size)}MB)\n` +
        `업로드 한도는 ${toMB(MAX_UPLOAD_BYTES)}MB입니다. 영상 길이를 줄이거나 화질을 낮춰 다시 올려 주세요.`
    );
  }

  const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  if (body.size > RESUMABLE_THRESHOLD) {
    // 큰 파일(주로 동영상): 6MB씩 나눠 올림 → 모바일 데이터에서도 끊기지 않고, 끊겨도 이어서 전송
    await uploadResumable(path, body, contentType, "31536000", onBytes);
  } else {
    // 모바일 데이터가 잠깐 끊긴 경우를 위해 네트워크 오류만 최대 2번 더 시도
    for (let attempt = 0; ; attempt++) {
      const { error } = await supabase.storage.from(BUCKET).upload(path, body, {
        cacheControl: "31536000",
        upsert: false,
        contentType,
      });
      if (!error) break;
      const message = toErrorMessage(error);
      // 앞선 시도가 실제로는 올라갔는데 응답만 못 받은 경우 (파일명이 매번 달라 다른 파일과 겹칠 일은 없음)
      if (attempt > 0 && /already exists|duplicate/i.test(message)) break;
      if (attempt >= 2 || !/Failed to fetch|NetworkError|Load failed/i.test(message)) {
        throw new Error(`[Storage 업로드 실패] ${message}`);
      }
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
    onBytes?.(body.size);
  }

  // 목록 카드용 작은 사진도 함께 저장 (실패해도 카드는 원본으로 대신 보여주므로 무시)
  if (isCompressibleImage(file.type)) {
    try {
      const thumb = await makeThumbnail(body);
      if (thumb) {
        await supabase.storage.from(BUCKET).upload(thumbPathFor(path), thumb, {
          cacheControl: "604800",
          upsert: true,
          contentType: "image/webp",
        });
      }
    } catch {
      /* 무시 */
    }
  }

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

/** 하위 호환 — 이미지 단일 업로드 */
export async function uploadImage(file: File): Promise<string> {
  return uploadFile(file);
}

/** 여러 파일 병렬 업로드 */
export async function uploadImages(files: File[]): Promise<string[]> {
  return Promise.all(files.map((f) => uploadFile(f)));
}

/**
 * 여러 파일 순차 업로드 + 진행률 콜백 (0 → 100)
 * - 파일 수가 많거나 동영상처럼 용량이 클 때 프로그레스 바에 활용
 * - onUploaded: 한 개 올라갈 때마다 호출 (중간에 실패해도 올라간 파일을 기억해 두는 용도)
 */
export async function uploadFilesWithProgress(
  files: File[],
  onProgress: (percent: number) => void,
  onUploaded?: (index: number, url: string) => void
): Promise<string[]> {
  const urls: string[] = [];
  const total = files.reduce((sum, f) => sum + f.size, 0) || 1;
  let done = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    // 파일 안에서도 진행률이 움직이도록 바이트 단위로 계산 (압축으로 크기가 바뀌어도 100%를 넘지 않게 제한)
    const url = await uploadFile(f, (bytes) => {
      const part = Math.min(bytes, f.size);
      onProgress(Math.min(99, Math.round(((done + part) / total) * 100)));
    });
    urls.push(url);
    onUploaded?.(i, url);
    done += f.size;
    onProgress(Math.round((done / total) * 100));
  }
  return urls;
}

/**
 * Storage에서 이미지 파일 삭제 (편집 시 제거된 기존 이미지 정리용)
 * - URL 에서 버킷 이후 경로를 추출해 remove 호출
 * - 실패해도 저장 흐름에 영향 없도록 warn 처리
 */
export async function deleteStorageFiles(urls: string[]): Promise<void> {
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  const paths = urls
    .map((url) => {
      const idx = url.indexOf(marker);
      return idx !== -1 ? url.slice(idx + marker.length) : null;
    })
    .filter(Boolean) as string[];

  if (paths.length === 0) return;

  const { error } = await supabase.storage.from(BUCKET).remove(paths);
  if (error) console.warn("[Storage 파일 삭제 실패]", toErrorMessage(error));
}

/**
 * 저장된 모든 고유 태그 조회 (자동완성용)
 * - 이름 기준으로 중복 제거, 첫 번째 발견된 color 를 사용
 * - 반환: Tag[] ({name, color}[])
 */
export async function fetchAllTags(): Promise<Tag[]> {
  const { data, error } = await supabase
    .from("destinations")
    .select("tags");
  if (error) return [];

  const tagMap = new Map<string, string>(); // name → color (첫 발견 색상)
  (data ?? []).forEach((row) => {
    if (!Array.isArray(row.tags)) return;
    for (const item of row.tags as unknown[]) {
      if (item === null || item === undefined) continue;

      // 신버전: {name, color} 객체
      if (typeof item === "object" && "name" in (item as object)) {
        const t = item as { name?: unknown; color?: unknown };
        const name = String(t.name ?? "").trim();
        if (!name) continue;
        if (!tagMap.has(name)) tagMap.set(name, String(t.color ?? ""));
        continue;
      }

      // 구버전 폴백: string
      if (typeof item === "string" && item.trim()) {
        const name = item.trim();
        if (!tagMap.has(name)) tagMap.set(name, "");
      }
    }
  });

  return Array.from(tagMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, color]) => ({ name, color }));
}

/** 전체 여행지 조회 */
export async function fetchAllDestinations(): Promise<Destination[]> {
  const { data, error } = await supabase
    .from("destinations")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`[목록 조회 실패] ${toErrorMessage(error)}`);
  return (data ?? []).map(toDestination);
}

/** ID로 단일 여행지 조회 */
export async function fetchDestinationById(id: string): Promise<Destination | null> {
  try {
    const { data, error } = await supabase
      .from("destinations")
      .select("*")
      .eq("id", id)
      .single();
    if (error) {
      console.warn("[fetchDestinationById] DB 오류:", toErrorMessage(error));
      return null;
    }
    if (!data) return null;
    if (process.env.NODE_ENV === "development") {
      console.log("[fetchDestinationById] 원본 데이터:", data);
    }
    return toDestination(data as Record<string, unknown>);
  } catch (err) {
    console.error("[fetchDestinationById] 예외:", err);
    return null;
  }
}

/** 여행지 등록 */
export async function insertDestination(
  data: Omit<Destination, "id" | "viewCount" | "shareCount" | "createdAt" | "updatedAt">
): Promise<Destination> {
  const row = toDbRow(data);
  console.log("[insertDestination] image_credit 전송:", JSON.stringify(row.image_credit));
  const { data: created, error } = await supabase
    .from("destinations")
    .insert(row)
    .select()
    .single();
  if (error) throw new Error(`[DB 등록 실패] ${toErrorMessage(error)}`);
  return toDestination(created);
}

/** 여행지 수정 */
export async function updateDestinationById(
  id: string,
  data: Omit<Destination, "id" | "viewCount" | "shareCount" | "createdAt" | "updatedAt">
): Promise<Destination> {
  const row = toDbRow(data);
  console.log("[updateDestinationById] image_credit 전송:", JSON.stringify(row.image_credit));
  const { data: updated, error } = await supabase
    .from("destinations")
    .update(row)
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(`[DB 수정 실패] ${toErrorMessage(error)}`);
  return toDestination(updated);
}

/** 여행지 삭제 */
export async function deleteDestinationById(id: string): Promise<void> {
  const { error } = await supabase.from("destinations").delete().eq("id", id);
  if (error) throw new Error(`[DB 삭제 실패] ${toErrorMessage(error)}`);
}

/**
 * 페이지 조회·공유 로그 기록 (fire-and-forget)
 * 모든 방문을 기록하되, 아래 표시를 붙여 집계(view_logs_clean)에서만 제외한다.
 * - is_owner: 관리자로 로그인한 적 있는 기기, ?notrack=1 로 표시한 기기
 * - is_bot: 로봇·크롤러·자동화 브라우저
 * - is_repeat: 같은 기기에서 같은 페이지를 30분 안에 다시 연 경우
 * 규칙은 lib/tracking.ts 참고
 */
export async function insertViewLog(
  destinationId: string | null,
  eventType: "view" | "share" = "view"
): Promise<void> {
  try {
    applyNoTrackParam();

    const { data: { session } } = await supabase.auth.getSession();
    if (isAdminEmail(session?.user?.email)) markDeviceExcluded();

    const isOwner = isDeviceExcluded();
    const isBot = isLikelyBot();
    const isRepeat = isRecentRepeat(`${eventType}:${destinationId ?? "main"}`);
    const utmSource = getUtmSource();

    const userAgent =
      typeof navigator !== "undefined" ? navigator.userAgent : "";
    const referrer =
      typeof document !== "undefined" ? document.referrer : "";

    const { error } = await supabase.from("view_logs").insert({
      destination_id: destinationId,
      user_agent: userAgent,
      referrer: referrer,
      event_type: eventType,
      is_bot: isBot,
      is_owner: isOwner,
      is_repeat: isRepeat,
      utm_source: utmSource,
    });

    if (error) {
      console.warn("[view_log 기록 실패]", toErrorMessage(error));
    }
  } catch (err) {
    console.warn("[view_log 기록 예외]", err);
  }
}

// ──────────────────────────────────────────────
// 관리자 대시보드 통계
// ──────────────────────────────────────────────

export type StatsPeriod = "all" | "day" | "week" | "month";

/** 기간별 집계 시작 시각 (전체: null) */
export function getPeriodStart(period: StatsPeriod): string | null {
  if (period === "all") return null;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (period === "week") {
    const day = start.getDay();
    const diff = day === 0 ? 6 : day - 1;
    start.setDate(start.getDate() - diff);
  } else if (period === "month") {
    start.setDate(1);
  }
  return start.toISOString();
}

export const STATS_PERIOD_LABELS: Record<StatsPeriod, string> = {
  all: "전체",
  day: "일간",
  week: "주간",
  month: "월간",
};

function applySinceFilter<T extends { gte: (col: string, val: string) => T }>(
  query: T,
  since: string | null
): T {
  return since ? query.gte("created_at", since) : query;
}

/** RPC 실패 시 view_logs 직접 집계 */
async function fetchDestStatsDirect(
  since: string | null
): Promise<Record<string, { views: number; shares: number }>> {
  let query = supabase
    .from("view_logs_clean")
    .select("destination_id, event_type")
    .not("destination_id", "is", null);
  query = applySinceFilter(query, since);

  const { data, error } = await query;
  if (error) {
    console.warn("[destStats 직접 집계 실패]", toErrorMessage(error));
    return {};
  }

  const destStats: Record<string, { views: number; shares: number }> = {};
  for (const row of data ?? []) {
    const id = String(row.destination_id);
    if (!destStats[id]) destStats[id] = { views: 0, shares: 0 };
    if (row.event_type === "share") destStats[id].shares++;
    else destStats[id].views++;
  }
  return destStats;
}

export interface DashboardStats {
  /** event_type='view' 전체 건수 */
  totalViews: number;
  /** event_type='share' 전체 건수 */
  totalShares: number;
  /** destination_id IS NULL (메인 페이지 방문) */
  mainPageViews: number;
  /** destination_id IS NOT NULL (상세 페이지 조회) */
  detailPageViews: number;
  /** 게시글별 { views, shares } 맵 */
  destStats: Record<string, { views: number; shares: number }>;
}

export async function fetchDashboardStats(
  period: StatsPeriod = "all"
): Promise<DashboardStats> {
  const since = getPeriodStart(period);

  const totalViewsQ = applySinceFilter(
    supabase.from("view_logs_clean").select("*", { count: "exact", head: true }).eq("event_type", "view"),
    since
  );
  const totalSharesQ = applySinceFilter(
    supabase.from("view_logs_clean").select("*", { count: "exact", head: true }).eq("event_type", "share"),
    since
  );
  const mainQ = applySinceFilter(
    supabase
      .from("view_logs_clean")
      .select("*", { count: "exact", head: true })
      .eq("event_type", "view")
      .is("destination_id", null),
    since
  );
  const detailQ = applySinceFilter(
    supabase
      .from("view_logs_clean")
      .select("*", { count: "exact", head: true })
      .eq("event_type", "view")
      .not("destination_id", "is", null),
    since
  );

  const [totalViewsRes, totalSharesRes, mainRes, detailRes, destRes] =
    await Promise.all([
      totalViewsQ,
      totalSharesQ,
      mainQ,
      detailQ,
      supabase.rpc("get_destination_stats", { since_timestamptz: since }),
    ]);

  let destStats: Record<string, { views: number; shares: number }> = {};
  if (destRes.error) {
    console.warn("[get_destination_stats RPC 실패, 직접 집계]", toErrorMessage(destRes.error));
    destStats = await fetchDestStatsDirect(since);
  } else if (destRes.data) {
    for (const row of destRes.data as Array<{
      destination_id: string;
      view_count: number;
      share_count: number;
    }>) {
      destStats[row.destination_id] = {
        views: Number(row.view_count),
        shares: Number(row.share_count),
      };
    }
  }

  return {
    totalViews: totalViewsRes.count ?? 0,
    totalShares: totalSharesRes.count ?? 0,
    mainPageViews: mainRes.count ?? 0,
    detailPageViews: detailRes.count ?? 0,
    destStats,
  };
}

// ──────────────────────────────────────────────
// 날짜 범위 기반 상세 통계 (추이 그래프용)
// ──────────────────────────────────────────────

/** 하루 단위 집계 */
export interface DailyStat {
  date: string; // YYYY-MM-DD (로컬 기준)
  mainViews: number;
  detailViews: number;
  shares: number;
}

export interface RangeAnalytics {
  /** 전체 조회수 (메인 + 게시글) */
  totalViews: number;
  /** 게시글 조회수 */
  detailViews: number;
  /** 메인 방문수 */
  mainViews: number;
  /** 공유 횟수 */
  totalShares: number;
  /** 게시글별 { views, shares } */
  destStats: Record<string, { views: number; shares: number }>;
  /** 일자별 추이 (범위 내 모든 날짜, 데이터 없는 날은 0) */
  daily: DailyStat[];
}

/** Date → 로컬 YYYY-MM-DD */
function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * 지정 날짜 범위(로컬, 양끝 포함)의 조회·공유 로그를 집계
 * - fromDate: "YYYY-MM-DD" 또는 null(전체 기간)
 * - toDate: "YYYY-MM-DD"
 */
export async function fetchRangeAnalytics(
  fromDate: string | null,
  toDate: string
): Promise<RangeAnalytics> {
  const start = fromDate ? new Date(`${fromDate}T00:00:00`) : null;
  const end = new Date(`${toDate}T23:59:59.999`);

  // 범위 내 모든 날짜 버킷 초기화 (전체 기간은 데이터가 있는 날만 동적 생성)
  const buckets = new Map<string, DailyStat>();
  if (start) {
    for (
      let d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      d <= end;
      d.setDate(d.getDate() + 1)
    ) {
      const key = toLocalDateKey(d);
      buckets.set(key, { date: key, mainViews: 0, detailViews: 0, shares: 0 });
    }
  }

  const destStats: Record<string, { views: number; shares: number }> = {};
  let totalViews = 0;
  let detailViews = 0;
  let mainViews = 0;
  let totalShares = 0;

  const ensureBucket = (key: string) => {
    if (!buckets.has(key)) {
      buckets.set(key, { date: key, mainViews: 0, detailViews: 0, shares: 0 });
    }
    return buckets.get(key)!;
  };

  // 페이지네이션으로 전체 로그 수집 (기본 1000행 제한 대응)
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    let query = supabase
      .from("view_logs_clean")
      .select("created_at, event_type, destination_id")
      .lte("created_at", end.toISOString())
      .order("created_at", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (start) query = query.gte("created_at", start.toISOString());

    const { data, error } = await query;

    if (error) {
      console.warn("[fetchRangeAnalytics 실패]", toErrorMessage(error));
      break;
    }
    const rows = data ?? [];
    for (const row of rows) {
      const created = row.created_at ? new Date(String(row.created_at)) : null;
      if (!created) continue;
      const key = toLocalDateKey(created);
      const bucket = start ? buckets.get(key) : ensureBucket(key);
      const destId = row.destination_id ? String(row.destination_id) : null;
      const isShare = row.event_type === "share";

      if (isShare) {
        totalShares++;
        if (bucket) bucket.shares++;
        if (destId) {
          destStats[destId] ??= { views: 0, shares: 0 };
          destStats[destId].shares++;
        }
      } else {
        totalViews++;
        if (destId) {
          detailViews++;
          if (bucket) bucket.detailViews++;
          destStats[destId] ??= { views: 0, shares: 0 };
          destStats[destId].views++;
        } else {
          mainViews++;
          if (bucket) bucket.mainViews++;
        }
      }
    }
    if (rows.length < PAGE) break;
  }

  return {
    totalViews,
    detailViews,
    mainViews,
    totalShares,
    destStats,
    daily: Array.from(buckets.values()).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/**
 * 글 등록·수정·삭제 후 공개 페이지 캐시를 바로 갱신 (실패해도 1시간 안에 자동 반영되므로 무시)
 */
export async function refreshSitePages(): Promise<void> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch("/api/revalidate", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
  } catch {
    /* 무시 */
  }
}
