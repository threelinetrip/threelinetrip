"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Star } from "lucide-react";
import { shortSido } from "@/constants/regions";
import { thumbUrlFor, isVideoUrl } from "@/lib/media";
import type { Destination } from "@/lib/db/schema";

function firstLineOf(summary: string): string {
  return (summary ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

/** 가로형 여행지 카드 (사진 + 이름 + 세 줄 중 첫 줄 + 점수·지역). 상세 페이지 '근처 여행지'와 지역 페이지에서 사용 */
export default function DestinationRowCard({ item }: { item: Destination }) {
  const original = item.imageUrls?.find((u) => !isVideoUrl(u));
  const [src, setSrc] = useState(original ? thumbUrlFor(original) : undefined);
  return (
    <Link
      href={`/destination/${item.id}`}
      className="flex gap-3 p-2 rounded-xl border border-slate-100 bg-white hover:border-slate-200 hover:shadow-sm transition"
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
        </p>
      </div>
    </Link>
  );
}
