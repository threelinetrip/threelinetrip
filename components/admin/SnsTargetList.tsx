"use client";

import { useState } from "react";
import { PLATFORM_LABEL, formatKst, type SnsPlatform, type SnsPost } from "@/lib/sns";
import { retrySnsTarget } from "@/lib/sns-client";

/** 게시물 하나가 인스타·스레드에 각각 어떻게 됐는지 */
export default function SnsTargetList({ post, onChanged }: { post: SnsPost; onChanged: () => Promise<void> }) {
  const [error, setError] = useState("");
  const retry = async (platform: SnsPlatform) => {
    setError("");
    try {
      await retrySnsTarget(post.id, platform);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "다시 올리지 못했어요.");
    }
  };

  return (
    <ul className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-sm">
      {post.targets.map((t) => (
        <li key={t.platform} className="px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-700">{PLATFORM_LABEL[t.platform]}</span>
            <span className="text-right text-slate-500">
              {t.status === "scheduled" && `${formatKst(post.scheduledAt)} 예약`}
              {t.status === "working" && "올리는 중"}
              {t.status === "cancelled" && "취소함"}
              {t.status === "failed" && <span className="text-red-600">올리지 못함</span>}
              {t.status === "posted" &&
                (t.permalink ? (
                  <a href={t.permalink} target="_blank" rel="noreferrer" className="text-brand font-medium underline">
                    게시물 보기
                  </a>
                ) : (
                  <span className="text-emerald-700">올림 ✓</span>
                ))}
            </span>
          </div>
          {t.status === "failed" && (
            <p className="mt-1 text-red-600">
              {t.error}{" "}
              <button type="button" onClick={() => retry(t.platform)} className="underline font-medium">
                다시 올리기
              </button>
            </p>
          )}
        </li>
      ))}
      {error && <li className="px-3 py-2 text-red-600">{error}</li>}
    </ul>
  );
}
