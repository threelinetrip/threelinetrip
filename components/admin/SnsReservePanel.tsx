"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, Check, Loader2, Play, Send } from "lucide-react";
import { isVideoUrl, thumbUrlFor } from "@/lib/media";
import { buildCreditLine, buildInstaCaption, buildThreadsText } from "@/lib/insta-caption";
import {
  CAPTION_LIMIT,
  captionLength,
  MAX_MEDIA,
  PLATFORM_LABEL,
  formatKst,
  fromKstInput,
  nextTuesdayEvening,
  toKstInput,
  type SnsAccount,
  type SnsPlatform,
  type SnsPost,
} from "@/lib/sns";
import { cancelSnsPost, fetchSnsAccounts, markSnsPosted, saveSnsPost } from "@/lib/sns-client";
import SnsTargetList from "@/components/admin/SnsTargetList";
import type { CoverFraming } from "@/lib/insta-cover";
import type { Destination } from "@/lib/db/schema";

const PLATFORMS: SnsPlatform[] = ["instagram", "threads"];

interface Props {
  dest: Destination;
  /** 위쪽에서 고른 표지 사진과 위치 */
  coverUrl: string;
  framing: CoverFraming;
  ready: boolean;
  posts: SnsPost[];
  onChanged: () => Promise<void>;
}

export default function SnsReservePanel({ dest, coverUrl, framing, ready, posts, onChanged }: Props) {
  const editing = posts.find(
    (p) =>
      p.targets.some((t) => t.status === "scheduled" || t.status === "failed") &&
      !p.targets.some((t) => t.status === "working" || t.status === "posted")
  );
  const isEditing = !!editing;
  const history = posts.filter((p) => p !== editing && p.targets.some((t) => t.status !== "cancelled"));
  const saved = (platform: SnsPlatform) => editing?.targets.find((t) => t.platform === platform);

  const creditOf = useMemo(() => {
    const map = new Map(dest.imageUrls.map((u, i) => [u, dest.imageCredits?.[i]?.trim() ?? ""]));
    return (url: string) => map.get(url) ?? "";
  }, [dest]);

  const [accounts, setAccounts] = useState<SnsAccount[] | null>(null);
  const [chosen, setChosen] = useState<Record<SnsPlatform, boolean>>(() => ({
    instagram: editing ? !!saved("instagram") : true,
    threads: editing ? !!saved("threads") : true,
  }));
  // 표지 말고 함께 올릴 것. 외부 사진(출처가 있는 것)은 사이트용으로 받은 것이라 처음에는 빼 둔다
  const [picked, setPicked] = useState<string[]>(() =>
    editing
      ? editing.media.slice(1).map((m) => m.url).filter((u) => dest.imageUrls.includes(u))
      : dest.imageUrls.filter((u) => u && !creditOf(u))
  );
  const [tab, setTab] = useState<SnsPlatform>("instagram");
  /** 직접 고친 글. 고치지 않았으면 undefined 로 두고 자동으로 만든 글을 쓴다 */
  const [edited, setEdited] = useState<Partial<Record<SnsPlatform, string>>>(() => ({
    instagram: saved("instagram")?.caption,
    threads: saved("threads")?.caption,
  }));
  const [when, setWhen] = useState(() => toKstInput(editing ? new Date(editing.scheduledAt) : nextTuesdayEvening()));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetchSnsAccounts()
      .then((list) => {
        setAccounts(list);
        // 한 곳만 연결돼 있으면 새 예약은 그곳만 골라 둔다. 나머지는 연결하는 대로 저절로 켜진다
        if (!isEditing && list.length) {
          setChosen({
            instagram: list.some((a) => a.platform === "instagram"),
            threads: list.some((a) => a.platform === "threads"),
          });
        }
      })
      .catch(() => setAccounts([]));
  }, [isEditing]);

  // 글에 올린 순서를 지킨다
  const others = dest.imageUrls.filter((u) => u && u !== coverUrl);
  const media = [coverUrl, ...others.filter((u) => picked.includes(u))].filter(Boolean);
  const creditLine = buildCreditLine(media.map(creditOf));
  const captions: Record<SnsPlatform, string> = {
    instagram: edited.instagram ?? [buildInstaCaption(dest), creditLine].filter(Boolean).join("\n\n"),
    threads: edited.threads ?? [buildThreadsText(dest), creditLine].filter(Boolean).join("\n\n"),
  };

  const targets = PLATFORMS.filter((p) => chosen[p]);
  const missing = accounts ? targets.filter((p) => !accounts.some((a) => a.platform === p)) : [];
  const tooLong = targets.find((p) => captionLength(p, captions[p]) > CAPTION_LIMIT[p]);
  const alreadyPosted = targets.filter((p) =>
    history.some((h) => h.targets.some((t) => t.platform === p && t.status === "posted"))
  );
  const photoCount = media.filter((u) => !isVideoUrl(u)).length;
  const videoCount = media.length - photoCount;
  const problem = !targets.length
    ? "올릴 곳을 하나 이상 골라 주세요."
    : missing.length
      ? `${missing.map((p) => PLATFORM_LABEL[p]).join("·")} 계정이 아직 연결되지 않았어요.`
      : media.length > MAX_MEDIA
        ? `사진·영상은 ${MAX_MEDIA}개까지 올릴 수 있어요. ${media.length - MAX_MEDIA}개를 빼 주세요.`
        : tooLong
          ? tooLong === "threads"
            ? `스레드 글이 너무 길어요. 한글로 ${Math.ceil((captionLength("threads", captions.threads) - CAPTION_LIMIT.threads) / 3)}자쯤 줄여 주세요.`
            : `인스타그램 글이 너무 길어요. ${CAPTION_LIMIT.instagram}자까지 쓸 수 있어요.`
          : "";

  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
      await onChanged();
      setMessage({ ok: true, text: done });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "저장하지 못했어요." });
    } finally {
      setBusy(false);
    }
  };

  const save = (at: Date, now: boolean) => {
    if (!now && !(at.getTime() > Date.now())) {
      setMessage({ ok: false, text: "지난 시간이에요. 앞으로 올릴 시간을 골라 주세요." });
      return;
    }
    if (alreadyPosted.length && !confirm(`${alreadyPosted.map((p) => PLATFORM_LABEL[p]).join("·")}에 이미 올린 글이에요. 한 번 더 올릴까요?`)) return;
    if (now && !confirm(`${targets.map((p) => PLATFORM_LABEL[p]).join("·")}에 지금 바로 올릴까요?`)) return;
    return run(
      () =>
        saveSnsPost({
          id: editing?.id,
          destinationId: dest.id,
          title: dest.title,
          media: media.map((url) => ({ type: isVideoUrl(url) ? "video" : "image", url })),
          cover: { title: dest.title, sido: dest.sido, sigungu: dest.sigungu, rating: dest.rating, framing },
          scheduledAt: at,
          targets: Object.fromEntries(targets.map((p) => [p, captions[p]])),
        }),
      now ? "올리는 중이에요. 몇 분 안에 올라가요. 'SNS 예약'에서 확인할 수 있어요." : `${formatKst(at)}에 올라가요.`
    );
  };

  const whenDate = when ? fromKstInput(when) : null;
  const disabled = busy || !ready || !accounts || !!problem;

  return (
    <section className="mt-8 border-t border-slate-200 pt-6">
      <h2 className="text-base font-semibold text-slate-800">인스타·스레드에 올리기</h2>

      {history.length > 0 && (
        <div className="mt-3 space-y-3">
          {history.map((p) => (
            <SnsTargetList key={p.id} post={p} onChanged={onChanged} />
          ))}
        </div>
      )}

      {editing && (
        <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          {editing.targets.some((t) => t.status === "failed") ? (
            <>올리지 못했어요. {editing.targets.find((t) => t.error)?.error}</>
          ) : (
            <>{formatKst(editing.scheduledAt)}에 예약돼 있어요. 아래에서 고친 뒤 다시 예약하면 바뀌어요.</>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => confirm("예약을 취소할까요?") && run(() => cancelSnsPost(editing.id), "예약을 취소했어요.")}
            className="block mt-2 underline font-medium"
          >
            예약 취소
          </button>
        </div>
      )}

      {/* 올릴 곳 */}
      <div className="mt-4 flex gap-5">
        {PLATFORMS.map((p) => (
          <label key={p} className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={chosen[p]}
              onChange={(e) => setChosen((c) => ({ ...c, [p]: e.target.checked }))}
              className="w-4 h-4 accent-[#1F3A5F]"
            />
            {PLATFORM_LABEL[p]}
            {accounts && !accounts.some((a) => a.platform === p) && <span className="text-slate-500">(연결 전)</span>}
          </label>
        ))}
      </div>

      {/* 함께 올릴 사진·영상 */}
      <h3 className="mt-5 text-sm font-medium text-slate-700">
        사진 {photoCount}장{videoCount > 0 && ` · 영상 ${videoCount}개`}
        <span className="ml-2 font-normal text-slate-500">표지 다음에 이 순서로 올라가요. 눌러서 빼거나 넣어요.</span>
      </h3>
      <div className="mt-2 grid grid-cols-5 gap-1.5">
        {others.map((url) => {
          const on = picked.includes(url);
          return (
            <button
              key={url}
              type="button"
              aria-pressed={on}
              aria-label={`${isVideoUrl(url) ? "영상" : "사진"} ${on ? "빼기" : "넣기"}`}
              onClick={() => setPicked((l) => (on ? l.filter((u) => u !== url) : [...l, url]))}
              className={`relative aspect-[4/5] rounded-md overflow-hidden bg-slate-900 ring-2 ${on ? "ring-brand" : "ring-transparent"}`}
            >
              {isVideoUrl(url) ? (
                <>
                  <video src={`${url}#t=0.5`} muted playsInline preload="metadata" className={`w-full h-full object-cover ${on ? "" : "opacity-35"}`} />
                  <Play className="absolute inset-0 m-auto w-6 h-6 text-white fill-white drop-shadow" />
                </>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={thumbUrlFor(url)}
                  onError={(e) => {
                    if (e.currentTarget.src !== url) e.currentTarget.src = url;
                  }}
                  alt=""
                  className={`w-full h-full object-cover ${on ? "" : "opacity-35"}`}
                />
              )}
              {on && (
                <span className="absolute top-0.5 right-0.5 bg-brand text-white rounded-full p-0.5">
                  <Check className="w-3 h-3" />
                </span>
              )}
              {creditOf(url) && (
                <span className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[10px] py-0.5">외부 사진</span>
              )}
            </button>
          );
        })}
      </div>
      {media.some(creditOf) && (
        <p className="mt-2 text-xs text-amber-700">
          외부 사진이 들어 있어요. 사이트용으로 받은 사진은 인스타용으로 다시 받아야 할 수 있어요. 출처는 글 끝에 자동으로 붙어요.
        </p>
      )}

      {/* 글 */}
      <div className="mt-5 flex border-b border-slate-200">
        {PLATFORMS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setTab(p)}
            className={`px-4 py-2 text-sm -mb-px border-b-2 ${
              tab === p ? "border-brand text-brand font-semibold" : "border-transparent text-slate-500"
            }`}
          >
            {p === "instagram" ? "인스타 글" : "스레드 글"}
          </button>
        ))}
      </div>
      <textarea
        aria-label={`${PLATFORM_LABEL[tab]} 글`}
        value={captions[tab]}
        onChange={(e) => setEdited((c) => ({ ...c, [tab]: e.target.value }))}
        rows={11}
        className="mt-2 w-full p-3 text-sm leading-relaxed border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-200"
      />
      <div className="flex justify-between text-xs text-slate-500">
        <span>
          {captionLength(tab, captions[tab])} / {CAPTION_LIMIT[tab]}
          {tab === "threads" ? " (스레드는 한글 한 글자를 3으로 세요)" : "자"}
        </span>
        {edited[tab] !== undefined && (
          <button type="button" className="underline" onClick={() => setEdited((c) => ({ ...c, [tab]: undefined }))}>
            사이트 글로 다시 채우기
          </button>
        )}
      </div>

      {/* 시간·버튼 */}
      <label className="block mt-5 text-sm font-medium text-slate-700">
        올릴 때 (한국 시간)
        <input
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          className="block mt-1 w-full px-3 py-2.5 font-normal border border-slate-200 rounded-xl bg-white"
        />
      </label>
      {problem && (
        <p className="mt-3 text-sm text-red-600">
          {problem}{" "}
          {missing.length > 0 && (
            <Link href="/admin/sns" className="underline font-medium">
              계정 연결하기
            </Link>
          )}
        </p>
      )}
      <div className="mt-3 space-y-2">
        <button
          type="button"
          disabled={disabled || !whenDate}
          onClick={() => whenDate && save(whenDate, false)}
          className="w-full inline-flex items-center justify-center gap-2 py-3.5 rounded-xl bg-brand text-white font-semibold disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <CalendarClock className="w-5 h-5" />}
          {whenDate ? `${formatKst(whenDate)}에 ${editing ? "다시 " : ""}예약` : "시간을 골라 주세요"}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => save(new Date(), true)}
          className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl border border-slate-200 text-slate-700 font-medium disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          지금 바로 올리기
        </button>
      </div>
      {message && (
        <p role="status" className={`mt-3 text-sm ${message.ok ? "text-emerald-700" : "text-red-600"}`}>
          {message.text}
        </p>
      )}
      {!editing && history.length === 0 && (
        <button
          type="button"
          disabled={busy || !targets.length}
          onClick={() =>
            confirm(`${targets.map((p) => PLATFORM_LABEL[p]).join("·")}에 이미 직접 올린 글로 표시할까요?`) &&
            run(() => markSnsPosted(dest.id, targets), "올린 글로 표시했어요.")
          }
          className="mt-4 text-sm text-slate-500 underline"
        >
          이미 직접 올린 글이에요
        </button>
      )}
    </section>
  );
}
