import type { Metadata } from "next";
import Link from "next/link";
import { getAllDestinations } from "@/lib/server/destinations";
import { REGION_KEYS, destinationsByRegion, groupByVerdict, regionDisplayName } from "@/lib/region-pages";
import { SITE_URL } from "@/constants/site";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "지역별 가볼만한곳",
  description: "직접 다녀온 국내 여행지를 시/도별로 모았어요. 갈 만한 곳과 안 가도 될 곳을 지역마다 한눈에 확인하세요.",
  alternates: { canonical: `${SITE_URL}/region` },
};

/** 지역 페이지 모음: 글이 있는 시/도만 */
export default async function RegionIndexPage() {
  const byRegion = destinationsByRegion(await getAllDestinations());
  const regions = REGION_KEYS.filter((k) => (byRegion.get(k)?.length ?? 0) > 0);

  return (
    <main className="min-h-screen bg-white">
      <div className="max-w-2xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold text-slate-900">지역별 가볼만한곳</h1>
        <p className="mt-2 mb-6 text-slate-600">가려는 지역을 고르면 갈 만한 곳과 안 가도 될 곳을 나눠 보여 드려요.</p>
        <ul className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {regions.map((k) => {
            const items = byRegion.get(k) ?? [];
            const go = groupByVerdict(items)[0].items.length;
            return (
              <li key={k}>
                <Link
                  href={`/region/${encodeURIComponent(k)}`}
                  className="block rounded-xl border border-slate-100 bg-slate-50 px-4 py-3 hover:border-slate-200"
                >
                  <p className="font-semibold text-slate-900">{regionDisplayName(k)}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {items.length}곳 · 갈 만한 곳 {go}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </main>
  );
}
