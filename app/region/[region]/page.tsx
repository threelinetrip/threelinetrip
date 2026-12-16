import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight } from "lucide-react";
import DestinationRowCard from "@/components/DestinationRowCard";
import { getAllDestinations } from "@/lib/server/destinations";
import {
  REGION_KEYS,
  REGION_INDEX_MIN,
  destinationsByRegion,
  groupByVerdict,
  regionDisplayName,
} from "@/lib/region-pages";
import { SITE_URL, SITE_NAME, DEFAULT_OG_IMAGE } from "@/constants/site";
import { pickShareableImages } from "@/lib/media";

// 목록·상세와 같은 주기로 재생성 (관리자 글 등록 시엔 즉시 갱신)
export const revalidate = 3600;

interface PageProps {
  params: Promise<{ region: string }>;
}

/** 배포할 때 글이 있는 지역 페이지를 미리 만들어 둔다. 새 지역은 첫 방문 때 만들어짐 */
export async function generateStaticParams() {
  try {
    const byRegion = destinationsByRegion(await getAllDestinations());
    return [...byRegion.keys()].map((region) => ({ region }));
  } catch {
    return [];
  }
}

function decodeKey(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function loadRegion(raw: string) {
  const key = decodeKey(raw);
  if (!REGION_KEYS.includes(key)) return null;
  const all = await getAllDestinations();
  const byRegion = destinationsByRegion(all);
  const items = byRegion.get(key) ?? [];
  if (items.length === 0) return null;
  return { key, name: regionDisplayName(key), items, groups: groupByVerdict(items), byRegion };
}

function regionUrl(key: string): string {
  return `${SITE_URL}/region/${encodeURIComponent(key)}`;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { region } = await params;
  const data = await loadRegion(region);
  if (!data) return {};
  const { key, name, items, groups } = data;
  const [go, taste, skip] = groups.map((g) => g.items.length);

  const title = `${name} 가볼만한곳, 직접 가 보고 가린 ${items.length}곳`;
  const description =
    `${name} 여행지 ${items.length}곳을 직접 다녀와 점수를 매겼어요. ` +
    `갈 만한 곳 ${go}곳, 취향 따라 ${taste}곳, 안 가도 될 곳 ${skip}곳으로 나눠 세 줄로 정리했어요.`;
  const url = regionUrl(key);
  const best = groups.flatMap((g) => g.items).flatMap((d) => pickShareableImages(d.imageUrls))[0];
  const ogImage = best ?? DEFAULT_OG_IMAGE;
  const fullTitle = `${title} | ${SITE_NAME}`;

  return {
    title,
    description,
    alternates: { canonical: url },
    // 글이 너무 적은 지역은 검색 결과에 내보내지 않음 (링크는 따라가게)
    ...(items.length < REGION_INDEX_MIN && { robots: { index: false, follow: true } }),
    openGraph: {
      type: "website",
      locale: "ko_KR",
      url,
      siteName: SITE_NAME,
      title: fullTitle,
      description,
      images: [{ url: ogImage, alt: `${name} 여행지` }],
    },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [ogImage] },
  };
}

export default async function RegionPage({ params }: PageProps) {
  const { region } = await params;
  const data = await loadRegion(region);
  if (!data) notFound();
  const { key, name, items, groups, byRegion } = data;

  const others = REGION_KEYS.filter((k) => k !== key && (byRegion.get(k)?.length ?? 0) > 0);

  const jsonLd = JSON.stringify([
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: SITE_NAME, item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "지역별 여행지", item: `${SITE_URL}/region` },
        { "@type": "ListItem", position: 3, name, item: regionUrl(key) },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: `${name} 가볼만한곳`,
      itemListElement: groups
        .flatMap((g) => g.items)
        .map((d, i) => ({
          "@type": "ListItem",
          position: i + 1,
          url: `${SITE_URL}/destination/${d.id}`,
          name: d.title,
        })),
    },
  ]).replace(/</g, "\\u003c");

  return (
    <main className="min-h-screen bg-white">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <div className="max-w-2xl mx-auto px-4 py-8">
        {/* 위치 표시 */}
        <nav aria-label="현재 위치" className="flex items-center gap-1 text-xs text-slate-500 mb-4">
          <Link href="/" className="hover:text-slate-900">홈</Link>
          <ChevronRight className="w-3 h-3" />
          <Link href="/region" className="hover:text-slate-900">지역별</Link>
          <ChevronRight className="w-3 h-3" />
          <span className="text-slate-700">{name}</span>
        </nav>

        <h1 className="text-2xl font-bold text-slate-900">{name} 가볼만한곳</h1>
        <p className="mt-2 text-slate-600 leading-relaxed">
          {name}에서 직접 가 본 {items.length}곳을 점수대로 나눴어요.
          <br className="hidden sm:block" /> 갈지 말지 고민될 때 먼저 확인해 보세요.
        </p>

        {/* 묶음 바로가기 */}
        <div className="mt-5 mb-8 grid grid-cols-3 gap-2">
          {groups.map((g) => (
            <a
              key={g.id}
              href={`#${g.id}`}
              className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-3 text-center hover:border-slate-200"
            >
              <p className="text-xs text-slate-500">{g.title}</p>
              <p className="mt-0.5 text-lg font-bold text-slate-900">{g.items.length}곳</p>
            </a>
          ))}
        </div>

        {groups.map((g) => (
          <section key={g.id} id={g.id} className="mb-10 scroll-mt-20" aria-labelledby={`${g.id}-heading`}>
            <div className="mb-3">
              <h2 id={`${g.id}-heading`} className="text-lg font-bold text-slate-900">
                {g.title} <span className="text-slate-400 font-medium">{g.items.length}</span>
              </h2>
              <p className="text-sm text-slate-500">{g.description}</p>
            </div>
            {g.items.length > 0 ? (
              <div className="flex flex-col gap-2">
                {g.items.map((d) => (
                  <DestinationRowCard key={d.id} item={d} />
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-400 py-4 text-center rounded-xl border border-dashed border-slate-200">
                아직 이 묶음에 들어간 곳이 없어요.
              </p>
            )}
          </section>
        ))}

        <p className="text-xs text-slate-500 mb-10">
          점수는 운영자가 직접 다녀와서 매긴 점수예요. 사람마다 다르게 느낄 수 있어요.
        </p>

        {/* 다른 지역 */}
        {others.length > 0 && (
          <section aria-labelledby="other-regions" className="border-t border-slate-100 pt-6">
            <h2 id="other-regions" className="text-base font-bold text-slate-900 mb-3">다른 지역도 보기</h2>
            <div className="flex flex-wrap gap-2">
              {others.map((k) => (
                <Link
                  key={k}
                  href={`/region/${encodeURIComponent(k)}`}
                  className="px-3 py-1.5 rounded-full border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                >
                  {regionDisplayName(k)} <span className="text-slate-400">{byRegion.get(k)?.length}</span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
