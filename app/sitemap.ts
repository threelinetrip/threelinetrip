import type { MetadataRoute } from "next";
import { SITE_URL } from "@/constants/site";
import { fetchAllDestinations } from "@/lib/supabase";
import { REGION_INDEX_MIN, destinationsByRegion } from "@/lib/region-pages";

// 새 여행지가 배포 없이도 1시간 안에 sitemap에 반영되도록 재생성
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const destinations = await fetchAllDestinations();

  // 글이 충분한 지역 페이지만 (적은 곳은 noindex라 넣지 않음)
  const regions = [...destinationsByRegion(destinations).entries()].filter(
    ([, items]) => items.length >= REGION_INDEX_MIN
  );

  return [
    {
      url: SITE_URL,
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: `${SITE_URL}/region`,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    },
    ...regions.map(([key]) => ({
      url: `${SITE_URL}/region/${encodeURIComponent(key)}`,
      changeFrequency: "weekly" as const,
      priority: 0.9,
    })),
    ...destinations.map((d) => ({
      url: `${SITE_URL}/destination/${d.id}`,
      lastModified: d.updatedAt ?? d.createdAt,
      changeFrequency: "weekly" as const,
      priority: 0.8,
    })),
  ];
}
