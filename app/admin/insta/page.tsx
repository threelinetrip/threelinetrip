"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Noto_Sans_KR } from "next/font/google";
import { ArrowLeft, Check, ChevronDown, Copy, Download, Loader2, Send } from "lucide-react";
import { fetchDestinationById } from "@/lib/supabase";
import { isVideoUrl, thumbUrlFor } from "@/lib/media";
import {
  COVER_HEIGHT,
  COVER_WIDTH,
  DEFAULT_FRAMING,
  canvasToJpegFile,
  drawCover,
  getCropRect,
  imageUrlToJpegFile,
  loadCorsImage,
  type CoverFraming,
} from "@/lib/insta-cover";
import { buildInstaCaption } from "@/lib/insta-caption";
import { getRatingLabel } from "@/constants/rating";
import { fetchSnsPosts } from "@/lib/sns-client";
import type { SnsPost } from "@/lib/sns";
import SnsReservePanel from "@/components/admin/SnsReservePanel";
import type { Destination } from "@/lib/db/schema";

// 표지용 굵은 한글 폰트 (장소명 900, 점수 700, 나머지 500)
const coverFont = Noto_Sans_KR({
  weight: ["500", "700", "900"],
  subsets: ["latin"],
  display: "block",
  preload: false,
});

/** 인스타가 한 게시물에 받는 사진 수에 맞춰 표지 포함 최대 10장 */
const MAX_FILES = 10;

type Status = { kind: "idle" } | { kind: "busy"; text: string } | { kind: "done"; text: string } | { kind: "error"; text: string };

function safeFileName(s: string) {
  return s.replace(/[\\/:*?"<>|\s]+/g, "_") || "cover";
}

/** 사진을 휴대폰 공유 창(인스타·사진 저장 등)으로 보낸다. 지원하지 않는 기기면 내려받기 */
async function shareOrDownload(files: File[]): Promise<"shared" | "downloaded" | "cancelled"> {
  if (typeof navigator !== "undefined" && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      // 공유가 막히면 아래에서 내려받기로 대신한다
    }
  }
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const a = document.createElement("a");
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    await new Promise((r) => setTimeout(r, 300));
  }
  return "downloaded";
}

function InstaCoverEditor() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") ?? "";

  const [dest, setDest] = useState<Destination | null>(null);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState(0);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [imgError, setImgError] = useState("");
  const [fontReady, setFontReady] = useState(false);
  const [framing, setFraming] = useState<CoverFraming>(DEFAULT_FRAMING);
  const [caption, setCaption] = useState("");
  const [posts, setPosts] = useState<SnsPost[] | null>(null);
  const [postsError, setPostsError] = useState("");
  const [sendOthers, setSendOthers] = useState(true);
  const [captionCopied, setCaptionCopied] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** 저장된 예약을 불러온 직후에는, 사진을 바꿔도 저장된 위치를 그대로 쓴다 */
  const savedFramingRef = useRef<CoverFraming | null>(null);
  const dragRef = useRef<{ x: number; y: number; framing: CoverFraming } | null>(null);

  const photos = useMemo(
    () => (dest?.imageUrls ?? []).filter((u) => u && !isVideoUrl(u)),
    [dest]
  );

  // 글 불러오기
  useEffect(() => {
    if (!id) {
      setLoadError("어떤 글의 표지인지 알 수 없어요. 게시글 관리에서 '인스타' 버튼으로 들어와 주세요.");
      return;
    }
    (async () => {
      const d = await fetchDestinationById(id);
      if (!d) return setLoadError("글을 찾지 못했어요.");
      const list = await fetchSnsPosts(id).catch(() => {
        setPostsError("예약 정보를 불러오지 못했어요. 화면을 새로고침해 주세요.");
        return null;
      });
      // 예약해 둔 것이 있으면 그 표지 그대로 연다. 없으면 직접 찍은(출처가 없는) 첫 사진을 표지로
      const imgs = d.imageUrls.filter((u) => u && !isVideoUrl(u));
      const reserved = list?.find((p) => p.targets.some((t) => t.status === "scheduled" || t.status === "failed"));
      const savedIndex = reserved ? imgs.indexOf(reserved.media[0]?.url ?? "") : -1;
      if (savedIndex >= 0) savedFramingRef.current = reserved?.cover?.framing ?? null;
      const own = imgs.findIndex((u) => !d.imageCredits?.[d.imageUrls.indexOf(u)]?.trim());
      setSelected(Math.max(0, savedIndex >= 0 ? savedIndex : own));
      setPosts(list);
      setDest(d);
      setCaption(buildInstaCaption(d));
    })();
  }, [id]);

  const reloadPosts = useCallback(async () => {
    setPosts(await fetchSnsPosts(id));
  }, [id]);

  // 폰트 불러오기: 표지에 들어갈 글자가 모두 준비된 뒤에 그린다
  useEffect(() => {
    if (!dest) return;
    // 첫 번째 이름(실제 웹폰트)만 불러온다. 대체 폰트(local Arial)는 기기에 없으면 실패해서 전체가 실패로 끝난다
    const family = coverFont.style.fontFamily.split(",")[0].trim();
    const text = `${dest.title}${dest.sido}${dest.sigungu}${getRatingLabel(dest.rating)}0123456789.점세줄여행 thlt.kr`;
    Promise.all(
      ["500 44px", "700 76px", "900 120px"].map((f) => document.fonts.load(`${f} ${family}`, text))
    )
      .catch(() => undefined)
      .finally(() => setFontReady(true));
  }, [dest]);

  // 고른 사진 불러오기
  useEffect(() => {
    const url = photos[selected];
    if (!url) return;
    let cancelled = false;
    setImg(null);
    setImgError("");
    setFraming(savedFramingRef.current ?? DEFAULT_FRAMING);
    savedFramingRef.current = null;
    loadCorsImage(url)
      .then((loaded) => !cancelled && setImg(loaded))
      .catch(() => !cancelled && setImgError("이 사진을 불러오지 못했어요. 다른 사진을 골라 주세요."));
    return () => {
      cancelled = true;
    };
  }, [photos, selected]);

  // 표지 다시 그리기
  useEffect(() => {
    if (!dest || !img || !fontReady || !canvasRef.current) return;
    const raf = requestAnimationFrame(() => {
      if (canvasRef.current) drawCover(canvasRef.current, img, dest, framing, coverFont.style.fontFamily);
    });
    return () => cancelAnimationFrame(raf);
  }, [dest, img, fontReady, framing]);

  // 사진 끌어서 위치 맞추기
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!img) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, framing };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = dragRef.current;
    if (!start || !img) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const toCover = COVER_WIDTH / rect.width;
    const { sw, sh, scale } = getCropRect(img.width, img.height, start.framing);
    const spareX = img.width - sw;
    const spareY = img.height - sh;
    const dx = ((e.clientX - start.x) * toCover) / scale;
    const dy = ((e.clientY - start.y) * toCover) / scale;
    setFraming({
      ...start.framing,
      focusX: spareX > 0.5 ? Math.min(1, Math.max(0, start.framing.focusX - dx / spareX)) : 0.5,
      focusY: spareY > 0.5 ? Math.min(1, Math.max(0, start.framing.focusY - dy / spareY)) : 0.5,
    });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const copyCaption = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(caption);
      setCaptionCopied(true);
      setTimeout(() => setCaptionCopied(false), 2500);
      return true;
    } catch {
      return false;
    }
  }, [caption]);

  const makeCoverFile = useCallback(async () => {
    if (!canvasRef.current || !dest) throw new Error("표지가 아직 준비되지 않았어요.");
    return canvasToJpegFile(canvasRef.current, `${safeFileName(dest.title)}_표지.jpg`);
  }, [dest]);

  /** 캡션 복사 → 표지(+다른 사진) 를 공유 창으로 */
  const handleSendToInsta = async () => {
    if (!dest) return;
    const copied = await copyCaption();
    try {
      setStatus({ kind: "busy", text: "사진 준비 중…" });
      const files: File[] = [await makeCoverFile()];
      if (sendOthers) {
        const others = photos.filter((_, i) => i !== selected).slice(0, MAX_FILES - 1);
        for (let i = 0; i < others.length; i++) {
          setStatus({ kind: "busy", text: `사진 준비 중… (${i + 2}/${others.length + 1})` });
          try {
            files.push(await imageUrlToJpegFile(others[i], `${safeFileName(dest.title)}_${i + 2}.jpg`));
          } catch {
            // 한 장이 실패해도 나머지는 보낸다
          }
        }
      }
      setStatus({ kind: "busy", text: "공유 창을 여는 중…" });
      const result = await shareOrDownload(files);
      if (result === "cancelled") setStatus({ kind: "idle" });
      else
        setStatus({
          kind: "done",
          text:
            (result === "shared" ? "공유 창으로 보냈어요." : `사진 ${files.length}장을 내려받았어요.`) +
            (copied ? " 캡션도 복사돼 있으니 인스타에서 붙여넣기만 하면 돼요." : " 캡션은 아래 '캡션 복사' 버튼으로 복사해 주세요."),
        });
    } catch (e) {
      setStatus({ kind: "error", text: e instanceof Error ? e.message : "보내지 못했어요." });
    }
  };

  const handleSaveCover = async () => {
    try {
      setStatus({ kind: "busy", text: "표지 준비 중…" });
      const result = await shareOrDownload([await makeCoverFile()]);
      setStatus(result === "cancelled" ? { kind: "idle" } : { kind: "done", text: "표지를 보냈어요. 공유 창에서 '이미지 저장'을 누르면 사진첩에 저장돼요." });
    } catch (e) {
      setStatus({ kind: "error", text: e instanceof Error ? e.message : "저장하지 못했어요." });
    }
  };

  if (loadError) {
    return (
      <div className="max-w-md mx-auto px-4 py-10 text-center text-slate-600">
        <p className="mb-4">{loadError}</p>
        <Link href="/admin" className="text-brand font-medium hover:underline">게시글 관리로 →</Link>
      </div>
    );
  }

  if (!dest) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
      </div>
    );
  }

  const busy = status.kind === "busy";
  const ready = !!img && fontReady;

  return (
    <div className={`max-w-md mx-auto px-4 py-6 ${coverFont.className}`}>
      <div className="flex items-center gap-2 mb-4">
        <Link href="/admin" className="p-1.5 -ml-1.5 rounded-lg text-slate-500 hover:bg-slate-100" aria-label="게시글 관리로">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <h1 className="text-lg font-semibold text-slate-800">{dest.title} 올리기</h1>
      </div>

      {/* 표지 미리보기 */}
      <div className="relative w-full aspect-[4/5] rounded-xl overflow-hidden bg-slate-900">
        <canvas
          ref={canvasRef}
          width={COVER_WIDTH}
          height={COVER_HEIGHT}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className={`w-full h-full touch-none ${ready ? "cursor-grab active:cursor-grabbing" : "opacity-0"}`}
        />
        {!ready && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-white/70">
            {imgError || (photos.length === 0 ? "올린 사진이 없어요." : <Loader2 className="w-6 h-6 animate-spin" />)}
          </div>
        )}
      </div>
      <p className="mt-2 text-xs text-slate-500">사진을 손가락으로 끌면 보이는 위치를 바꿀 수 있어요.</p>

      {/* 확대 */}
      <div className="mt-3 flex items-center gap-3">
        <span className="text-sm text-slate-600 shrink-0">확대</span>
        <input
          type="range"
          min={1}
          max={2.5}
          step={0.01}
          value={framing.zoom}
          onChange={(e) => setFraming((f) => ({ ...f, zoom: Number(e.target.value) }))}
          className="w-full accent-[#1F3A5F]"
        />
        <button
          type="button"
          onClick={() => setFraming(DEFAULT_FRAMING)}
          className="text-xs text-slate-500 underline shrink-0"
        >
          처음대로
        </button>
      </div>

      {/* 표지 사진 고르기 */}
      {photos.length > 1 && (
        <div className="mt-5">
          <h2 className="text-sm font-medium text-slate-700 mb-2">표지 사진 고르기</h2>
          <div className="grid grid-cols-5 gap-1.5">
            {photos.map((url, i) => (
              <button
                key={url}
                type="button"
                onClick={() => setSelected(i)}
                className={`relative aspect-square rounded-md overflow-hidden ring-2 ${
                  i === selected ? "ring-brand" : "ring-transparent"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={thumbUrlFor(url)}
                  onError={(e) => {
                    if (e.currentTarget.src !== url) e.currentTarget.src = url;
                  }}
                  alt=""
                  className="w-full h-full object-cover"
                  loading="lazy"
                />
                {i === selected && (
                  <span className="absolute top-0.5 right-0.5 bg-brand text-white rounded-full p-0.5">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 인스타·스레드 예약 */}
      {posts && (
        <SnsReservePanel
          dest={dest}
          coverUrl={photos[selected] ?? ""}
          framing={framing}
          ready={ready}
          posts={posts}
          onChanged={reloadPosts}
        />
      )}
      {postsError && <p className="mt-6 text-sm text-red-600">{postsError}</p>}

      {/* 예전 방식: 앱에서 직접 올리기 */}
      <details className="mt-10 border-t border-slate-200 pt-4 group">
        <summary className="flex items-center justify-between cursor-pointer list-none text-sm font-medium text-slate-600">
          인스타 앱에서 직접 올리기
          <ChevronDown className="w-4 h-4 transition-transform group-open:rotate-180" />
        </summary>
      <div className="mt-4 space-y-2">
        {photos.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={sendOthers}
              onChange={(e) => setSendOthers(e.target.checked)}
              className="w-4 h-4 accent-[#1F3A5F]"
            />
            나머지 사진도 함께 보내기 (총 {Math.min(photos.length, MAX_FILES)}장)
          </label>
        )}
        <button
          type="button"
          disabled={!ready || busy}
          onClick={handleSendToInsta}
          className="w-full inline-flex items-center justify-center gap-2 py-3.5 rounded-xl bg-brand text-white font-semibold disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
          캡션 복사하고 인스타로 보내기
        </button>
        <button
          type="button"
          disabled={!ready || busy}
          onClick={handleSaveCover}
          className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl border border-slate-200 text-slate-700 font-medium disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
          표지만 저장
        </button>
        {status.kind !== "idle" && (
          <p
            className={`text-sm ${
              status.kind === "error" ? "text-red-600" : status.kind === "done" ? "text-emerald-700" : "text-slate-500"
            }`}
          >
            {status.text}
          </p>
        )}
      </div>

      {/* 캡션 */}
      <div className="mt-8">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-medium text-slate-700">인스타 캡션</h2>
          <button
            type="button"
            onClick={copyCaption}
            className={`inline-flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg border ${
              captionCopied ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "border-slate-200 text-slate-700"
            }`}
          >
            {captionCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {captionCopied ? "복사됨" : "캡션 복사"}
          </button>
        </div>
        <textarea
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          rows={12}
          className="w-full p-3 text-sm leading-relaxed border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-200"
        />
        <p className="mt-1 text-xs text-slate-500">여기서 고친 내용은 복사할 때만 쓰이고, 사이트 글은 바뀌지 않아요.</p>
      </div>
      </details>
    </div>
  );
}

export default function AdminInstaPage() {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-20">
          <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
        </div>
      }
    >
      <InstaCoverEditor />
    </Suspense>
  );
}
