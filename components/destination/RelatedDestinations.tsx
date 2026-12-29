"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Star } from "lucide-react";
import { shortSido } from "@/constants/regions";
import { thumbUrlFor, isVideoUrl } from "@/lib/media";
import type { RelatedDestination } from "@/lib/server/destinations";

function firstLineOf(summary: string): string {
  return (summary ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

function RelatedCard({ item }: { item: RelatedDestination }) {
  const original = item.imageUrls?.find((u) => !isVideoUrl(u));
  const [src, setSrc] = useState(original ? thumbUrlFor(original) : undefined);
  return (
    <Link
      href={`/destination/${item.id}`}
      className="flex gap-3 p-2 rounded-xl border border-slate-100 hover:border-slate-200 hover:shadow-sm transition"
    >
      <div className="relative w-24 h-20 sm:w-28 sm:h-24 shrink-0 rounded-lg overflow-hidden bg-slate-100">
        {src && (
          <Image
            src={src}
            alt={item.title}
            fill
            className="object-cover"
            sizes="112px"
            onError={() => { if (original && src !== original) setSrc(original); }}
          />
        )}
      </div>
      <div className="min-w-0 flex flex-col justify-center gap-1">
        <p className="font-semibold text-slate-900 truncate">{item.title}</p>
        <p className="text-sm text-slate-600 line-clamp-2 leading-snug">{firstLineOf(item.summary)}</p>
        <p className="flex items-center gap-1 text-xs text-slate-500">
          <Star className="w-3 h-3 fill-brand-accent text-brand-accent" />
          {item.rating}점 · {shortSido(item.sido)} {item.sigungu}
          {item.distanceKm !== null && ` · 약 ${Math.max(1, Math.round(item.distanceKm))}km`}
        </p>
      </div>
    </Link>
  );
}

/** 상세 페이지 아래 '근처 여행지' (30km 안에서 가까운 순, 없으면 점수 높은 곳) */
export default function RelatedDestinations({
  items,
  nearby,
}: {
  items: RelatedDestination[];
  nearby: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <section className="mb-8" aria-labelledby="related-heading">
      <h2 id="related-heading" className="text-base font-bold text-slate-900 mb-3">
        {nearby ? "근처에서 함께 갈 만한 곳" : "근처는 아니지만 점수가 높은 곳"}
      </h2>
      <div className="flex flex-col gap-2">
        {items.map((item) => (
          <RelatedCard key={item.id} item={item} />
        ))}
      </div>
    </section>
  );
}
