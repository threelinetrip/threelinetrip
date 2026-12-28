/**
 * 인스타·스레드 예약 게시에서 화면과 서버가 함께 쓰는 타입과 도우미
 */

import type { CoverData, CoverFraming } from "@/lib/insta-cover";

export type SnsPlatform = "instagram" | "threads";
export type SnsStatus = "scheduled" | "working" | "posted" | "failed" | "cancelled";

export const PLATFORM_LABEL: Record<SnsPlatform, string> = {
  instagram: "인스타그램",
  threads: "스레드",
};

/** 두 곳에 같은 구성으로 올리므로 더 적은 인스타 한도에 맞춘다 */
export const MAX_MEDIA = 10;
export const CAPTION_LIMIT: Record<SnsPlatform, number> = { instagram: 2200, threads: 500 };

/** 올릴 곳이 세는 방식의 글 길이. 스레드는 UTF-8 바이트로 세서 한글 한 글자가 3이다 */
export function captionLength(platform: SnsPlatform, text: string): number {
  return platform === "threads" ? new TextEncoder().encode(text).length : text.length;
}

/** Buffer 키를 만들 때 고를 수 있는 사용 기간(일). 키의 만료일은 API 로 알 수 없어 연결할 때 고르게 한다 */
export const KEY_DAYS = [365, 90, 60, 30, 7] as const;

export interface SnsMedia {
  type: "image" | "video";
  url: string;
}

export interface SnsCover extends CoverData {
  framing: CoverFraming;
}

export interface SnsTarget {
  platform: SnsPlatform;
  caption: string;
  status: SnsStatus;
  error: string | null;
  permalink: string | null;
  postedAt: string | null;
}

export interface SnsPost {
  id: string;
  destinationId: string | null;
  title: string;
  media: SnsMedia[];
  cover: SnsCover | null;
  scheduledAt: string;
  targets: SnsTarget[];
}

export interface SnsAccount {
  platform: SnsPlatform;
  username: string;
  expiresAt: string | null;
}

const KST_OFFSET = 9 * 60 * 60 * 1000;

/** 다음 화요일 저녁 7시 30분(한국 시간). 화요일 7시 30분 전이면 오늘 */
export function nextTuesdayEvening(now = new Date()): Date {
  const kst = new Date(now.getTime() + KST_OFFSET);
  const target = new Date(
    Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate() + ((2 - kst.getUTCDay() + 7) % 7), 19, 30)
  );
  if (target.getTime() <= kst.getTime()) target.setUTCDate(target.getUTCDate() + 7);
  return new Date(target.getTime() - KST_OFFSET);
}

/** Date → datetime-local 입력값 (한국 시간 기준) */
export function toKstInput(d: Date): string {
  return new Date(d.getTime() + KST_OFFSET).toISOString().slice(0, 16);
}

/** datetime-local 입력값(한국 시간) → Date */
export function fromKstInput(value: string): Date {
  return new Date(`${value}:00+09:00`);
}

/** "1월 5일(화) 오후 7:30" */
export function formatKst(iso: string | Date): string {
  return new Date(iso)
    .toLocaleString("ko-KR", {
      timeZone: "Asia/Seoul",
      month: "long",
      day: "numeric",
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    })
    .replace(/일 \((.)\)/, "일($1)");
}

/** "1/5 19:30" */
export function formatKstShort(iso: string | Date): string {
  const [date, time] = toKstInput(new Date(iso)).split("T");
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d} ${time}`;
}

/** 여러 곳의 상태를 글 하나의 표시로 줄인다: 손이 필요한 것부터 */
export function summarizeStatus(posts: SnsPost[]): { status: SnsStatus; post: SnsPost } | null {
  for (const status of ["failed", "working", "scheduled", "posted"] as const) {
    const post = posts.find((p) => p.targets.some((t) => t.status === status));
    if (post) return { status, post };
  }
  return null;
}
