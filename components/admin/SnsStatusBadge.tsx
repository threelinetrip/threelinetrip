import { formatKst, formatKstShort, type SnsPost, type SnsStatus } from "@/lib/sns";

const STYLE: Record<SnsStatus | "none", string> = {
  none: "bg-slate-100 text-slate-500",
  scheduled: "bg-amber-100 text-amber-800",
  working: "bg-blue-100 text-blue-800",
  posted: "bg-emerald-100 text-emerald-800",
  failed: "bg-red-100 text-red-700",
  cancelled: "bg-slate-100 text-slate-500",
};

/** 글 목록·예약 목록에서 쓰는 상태 표시 */
export default function SnsStatusBadge({ summary, compact = false }: {
  summary: { status: SnsStatus; post: SnsPost } | null;
  /** 좁은 표에서는 날짜만 짧게 */
  compact?: boolean;
}) {
  const status = summary?.status ?? "none";
  const text = {
    none: "아직 안 올림",
    scheduled: summary ? `${compact ? formatKstShort(summary.post.scheduledAt) : formatKst(summary.post.scheduledAt)} 예약` : "",
    working: "올리는 중",
    posted: "올림 ✓",
    failed: "실패",
    cancelled: "취소함",
  }[status];
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${STYLE[status]}`}>
      {text}
    </span>
  );
}
