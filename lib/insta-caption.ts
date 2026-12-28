/**
 * 인스타그램·스레드 글 만들기: 세 줄 + 해당 여행지 글 주소 (+ 인스타는 해시태그)
 */

import type { Destination } from "@/lib/db/schema";
import { SITE_URL } from "@/constants/site";
import { CAPTION_LIMIT, captionLength } from "@/lib/sns";

const SIDO_SHORT: Record<string, string> = {
  서울특별시: "서울",
  부산광역시: "부산",
  대구광역시: "대구",
  인천광역시: "인천",
  광주광역시: "광주",
  대전광역시: "대전",
  울산광역시: "울산",
  세종특별자치시: "세종",
  경기도: "경기",
  강원도: "강원",
  강원특별자치도: "강원",
  충청북도: "충북",
  충청남도: "충남",
  전라북도: "전북",
  전북특별자치도: "전북",
  전라남도: "전남",
  경상북도: "경북",
  경상남도: "경남",
  제주도: "제주",
  제주특별자치도: "제주",
};

/** "서산시" → "서산", "중구"처럼 두 글자면 그대로 */
function shortSigungu(s: string): string {
  const t = s.trim().split(/\s+/)[0] ?? "";
  if (t.length > 2 && /[시군구]$/.test(t)) return t.slice(0, -1);
  return t;
}

function toHashtag(s: string): string {
  const cleaned = s.replace(/[\s#.,·()[\]'"!?/\\-]+/g, "");
  return cleaned ? `#${cleaned}` : "";
}

/** 해당 여행지 상세 글 주소 */
export function destinationUrl(id: string): string {
  return `${SITE_URL}/destination/${id}`;
}

export function buildHashtags(d: Destination): string[] {
  const sido = SIDO_SHORT[d.sido.trim()] ?? d.sido.trim();
  const sigungu = shortSigungu(d.sigungu);
  const candidates = [
    "세줄여행",
    d.title,
    sigungu ? `${sigungu}여행` : "",
    sido && sido !== sigungu ? `${sido}여행` : "",
    "국내여행",
    ...(d.tags ?? []).map((t) => t?.name ?? ""),
  ];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const c of candidates) {
    const tag = toHashtag(c);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }
  return tags;
}

function numberedLines(d: Destination): string[] {
  return d.summary
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, i) => `${i + 1}. ${l}`);
}

/** 외부 사진을 함께 올릴 때 붙이는 출처 줄. credits 는 올리는 순서대로 */
export function buildCreditLine(credits: string[]): string {
  return credits
    .map((c, i) => (c.trim() ? `📷 ${i + 1}번째 사진 ${/^[©ⓒ]/.test(c.trim()) ? "" : "© "}${c.trim()}` : ""))
    .filter(Boolean)
    .join("\n");
}

/** 스레드 글: 해시태그 대신 주제 태그 하나를 게시할 때 따로 붙인다 */
export function buildThreadsText(d: Destination): string {
  // "제주 제주"처럼 같은 말이 겹치면 한 번만
  const region = [...new Set([SIDO_SHORT[d.sido.trim()] ?? d.sido.trim(), shortSigungu(d.sigungu)])].filter(Boolean).join(" ");
  const withLink = (link: string) =>
    [[d.title, region, `${d.rating}점`].filter(Boolean).join(" · "), "", ...numberedLines(d), "", link].join("\n");
  const full = withLink(`다른 곳도 세 줄로 → ${destinationUrl(d.id)}`);
  // 한도를 넘으면 안내 문구부터 뺀다. 세 줄은 건드리지 않는다
  return captionLength("threads", full) <= CAPTION_LIMIT.threads ? full : withLink(destinationUrl(d.id));
}

/** 인스타 캡션 전체 */
export function buildInstaCaption(d: Destination): string {
  const lines = numberedLines(d);
  const region = [d.sido, d.sigungu].map((s) => s.trim()).filter(Boolean).join(" ");
  return [
    `${d.title}${region ? ` (${region})` : ""}`,
    "",
    ...lines,
    "",
    `더 많은 사진과 비슷한 여행지는 세줄여행에서 👉 ${destinationUrl(d.id)}`,
    "",
    buildHashtags(d).join(" "),
  ].join("\n");
}
