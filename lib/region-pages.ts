import { REGIONS, regionKey } from "@/constants/regions";
import type { Destination } from "@/lib/db/schema";

/**
 * 지역 페이지(/region/강원 등) 공통 규칙.
 * 주소의 지역 이름은 시/도 줄임말(강원·경기…)을 쓰고, 광주·전남은 통합시 하나로 묶는다.
 * 글의 시/도 값만으로 자동 분류되므로 새 글이 올라오면 해당 지역 페이지에 저절로 들어간다.
 */

/** 화면·제목에 쓰는 지역 이름 (주소용 키와 다를 때만) */
const DISPLAY_NAME: Record<string, string> = { 광주전남: "광주·전남" };

/** 지역 키 순서: 시/도 목록 순서 그대로 */
export const REGION_KEYS: string[] = Array.from(new Set(REGIONS.map((r) => regionKey(r.sido))));

export function regionDisplayName(key: string): string {
  return DISPLAY_NAME[key] ?? key;
}

/** 시/도 → 지역 페이지 주소 (예: 강원특별자치도 → /region/강원) */
export function regionPath(sido: string): string {
  return `/region/${encodeURIComponent(regionKey(sido))}`;
}

/** 글이 이 수보다 적은 지역은 검색엔진 색인에서 빼고 사이트맵에도 넣지 않는다 (내용이 얇은 페이지 방지) */
export const REGION_INDEX_MIN = 3;

export interface RegionGroup {
  id: "go" | "taste" | "skip";
  title: string;
  description: string;
  items: Destination[];
}

/** 점수 기준 묶음: 4~5점 갈 만한 곳 / 3점 취향 따라 / 1~2점 안 가도 될 곳 */
export function groupByVerdict(items: Destination[]): RegionGroup[] {
  const sorted = [...items].sort(
    (a, b) => b.rating - a.rating || (b.createdAt ?? "").localeCompare(a.createdAt ?? "")
  );
  return [
    {
      id: "go" as const,
      title: "갈 만한 곳",
      description: "4~5점. 일부러 찾아가도 아깝지 않은 곳",
      items: sorted.filter((d) => d.rating >= 4),
    },
    {
      id: "taste" as const,
      title: "취향 따라",
      description: "3점. 좋아하는 사람에겐 좋고, 아니면 무난한 곳",
      items: sorted.filter((d) => d.rating >= 3 && d.rating < 4),
    },
    {
      id: "skip" as const,
      title: "안 가도 될 곳",
      description: "1~2점. 근처에 왔다면 몰라도 일부러 갈 필요는 없는 곳",
      items: sorted.filter((d) => d.rating < 3),
    },
  ];
}

/** 지역 키별 글 묶기 */
export function destinationsByRegion(all: Destination[]): Map<string, Destination[]> {
  const map = new Map<string, Destination[]>();
  for (const d of all) {
    if (!d.sido?.trim()) continue;
    const key = regionKey(d.sido.trim());
    map.set(key, [...(map.get(key) ?? []), d]);
  }
  return map;
}
