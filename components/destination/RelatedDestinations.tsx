import DestinationRowCard from "@/components/DestinationRowCard";
import type { Destination } from "@/lib/db/schema";

/** 상세 페이지 아래 '근처 여행지' (같은 시/군/구 → 같은 시/도 → 맞닿은 시/도) */
export default function RelatedDestinations({ items }: { items: Destination[] }) {
  if (items.length === 0) return null;
  return (
    <section className="mb-8" aria-labelledby="related-heading">
      <h2 id="related-heading" className="text-base font-bold text-slate-900 mb-3">
        근처에서 함께 갈 만한 곳
      </h2>
      <div className="flex flex-col gap-2">
        {items.map((item) => (
          <DestinationRowCard key={item.id} item={item} />
        ))}
      </div>
    </section>
  );
}
