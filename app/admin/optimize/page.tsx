"use client";

import { useState, useCallback } from "react";
import { Loader2, Play, Search, Images } from "lucide-react";
import { BUCKET, fetchAllDestinations, supabase } from "@/lib/supabase";
import { compressImage, makeThumbnail, SKIP_BYTES } from "@/lib/image-compress";
import { isVideoUrl, thumbPathFor } from "@/lib/media";

type Status = "pending" | "ok" | "skipped" | "error";

interface Row {
  url: string;
  path: string;
  title: string;
  /** 현재 용량(바이트). 확인 전에는 null */
  size: number | null;
  /** 압축 후 용량 */
  newSize?: number;
  status: Status;
  message?: string;
  /** 목록 카드용 작은 사진 */
  thumb?: "ok" | "error";
}

const MARKER = `/storage/v1/object/public/${BUCKET}/`;
const ORIGINAL_DIR = "original";

function formatSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "-";
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)}MB`;
  return `${Math.round(bytes / 1024)}KB`;
}

function toPath(url: string): string | null {
  const idx = url.indexOf(MARKER);
  if (idx === -1) return null;
  return decodeURIComponent(url.slice(idx + MARKER.length).split("?")[0]);
}

export default function AdminOptimizePage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<"idle" | "scan" | "run" | "thumb">("idle");
  const [error, setError] = useState("");

  const patchRow = useCallback((url: string, patch: Partial<Row>) => {
    setRows((prev) => prev.map((r) => (r.url === url ? { ...r, ...patch } : r)));
  }, []);

  /** 게시글에 쓰인 이미지 목록을 모으고 현재 용량을 확인 */
  const scan = async () => {
    setBusy("scan");
    setError("");
    try {
      const destinations = await fetchAllDestinations();
      const seen = new Set<string>();
      const list: Row[] = [];
      for (const d of destinations) {
        for (const url of d.imageUrls) {
          const path = toPath(url);
          if (!path || seen.has(url) || isVideoUrl(url) || path.startsWith(`${ORIGINAL_DIR}/`)) continue;
          seen.add(url);
          list.push({ url, path, title: d.title, size: null, status: "pending" });
        }
      }
      setRows(list);

      // 용량 확인 (HEAD 요청, 3개씩 병렬)
      for (let i = 0; i < list.length; i += 3) {
        await Promise.all(
          list.slice(i, i + 3).map(async (r) => {
            try {
              const res = await fetch(r.url, { method: "HEAD", cache: "no-store" });
              const len = Number(res.headers.get("content-length"));
              patchRow(r.url, { size: Number.isFinite(len) && len > 0 ? len : null });
            } catch {
              patchRow(r.url, { message: "용량 확인 실패" });
            }
          })
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("idle");
    }
  };

  /** 큰 이미지를 줄여 같은 경로에 덮어쓰기 (원본은 original/ 폴더에 보관) */
  const run = async () => {
    setBusy("run");
    setError("");
    try {
      const targets = rows.filter((r) => r.status === "pending" && (r.size === null || r.size > SKIP_BYTES));
      for (const r of targets) {
        try {
          const res = await fetch(`${r.url}?t=${Date.now()}`, { cache: "no-store" });
          if (!res.ok) throw new Error(`다운로드 실패 (${res.status})`);
          const blob = await res.blob();

          const isJpegPath = /\.jpe?g$/i.test(r.path);
          const result = await compressImage(blob, isJpegPath ? "jpeg" : "webp");
          if (result.skipped) {
            patchRow(r.url, { status: "skipped", message: "이미 충분히 작음" });
            continue;
          }

          // 1) 원본 보관 (이미 보관돼 있으면 에러를 무시)
          const backupPath = `${ORIGINAL_DIR}/${r.path}`;
          const { error: copyErr } = await supabase.storage.from(BUCKET).copy(r.path, backupPath);
          if (copyErr && !/exist|duplicate/i.test(copyErr.message)) {
            throw new Error(`원본 보관 실패: ${copyErr.message}`);
          }

          // 2) 같은 경로에 덮어쓰기 → DB에 저장된 주소는 그대로 유효
          const { error: upErr } = await supabase.storage.from(BUCKET).upload(r.path, result.blob, {
            upsert: true,
            cacheControl: "86400",
            contentType: result.type,
          });
          if (upErr) throw new Error(`덮어쓰기 실패: ${upErr.message}`);

          patchRow(r.url, { status: "ok", newSize: result.blob.size, message: undefined });
        } catch (e) {
          patchRow(r.url, { status: "error", message: e instanceof Error ? e.message : String(e) });
        }
      }
    } finally {
      setBusy("idle");
    }
  };

  /** 모든 사진의 작은 사진(긴 변 720px)을 thumb/ 폴더에 만들기. 다시 눌러도 덮어쓰기만 하므로 안전 */
  const runThumbs = async () => {
    setBusy("thumb");
    setError("");
    try {
      const targets = rows.filter((r) => r.thumb !== "ok");
      for (let i = 0; i < targets.length; i += 3) {
        await Promise.all(
          targets.slice(i, i + 3).map(async (r) => {
            try {
              const res = await fetch(r.url, { cache: "no-store" });
              if (!res.ok) throw new Error(`다운로드 실패 (${res.status})`);
              const thumb = await makeThumbnail(await res.blob());
              if (!thumb) throw new Error("작은 사진 생성 실패");
              const { error: upErr } = await supabase.storage.from(BUCKET).upload(thumbPathFor(r.path), thumb, {
                upsert: true,
                cacheControl: "604800",
                contentType: "image/webp",
              });
              if (upErr) throw new Error(upErr.message);
              patchRow(r.url, { thumb: "ok" });
            } catch (e) {
              patchRow(r.url, { thumb: "error", message: e instanceof Error ? e.message : String(e) });
            }
          })
        );
      }
    } finally {
      setBusy("idle");
    }
  };

  const thumbDone = rows.filter((r) => r.thumb === "ok").length;
  const thumbFail = rows.filter((r) => r.thumb === "error").length;
  const bigCount = rows.filter((r) => r.size !== null && r.size > SKIP_BYTES).length;
  const doneCount = rows.filter((r) => r.status === "ok").length;
  const before = rows.filter((r) => r.status === "ok").reduce((a, r) => a + (r.size ?? 0), 0);
  const after = rows.filter((r) => r.status === "ok").reduce((a, r) => a + (r.newSize ?? 0), 0);

  return (
    <main className="max-w-5xl mx-auto px-4 py-8">
      <h1 className="text-xl font-bold text-slate-900 mb-2">이미지 용량 정리</h1>
      <p className="text-sm text-slate-500 mb-6 leading-relaxed">
        게시글에 쓰인 사진 중 큰 것을 긴 변 1600px 이하로 줄여 같은 주소에 덮어씁니다. 게시글 데이터는 바뀌지 않고,
        원본은 저장소의 <code className="px-1 bg-slate-100 rounded">{ORIGINAL_DIR}/</code> 폴더에 보관됩니다.
      </p>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <button
          type="button"
          onClick={scan}
          disabled={busy !== "idle"}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-100 text-slate-800 text-sm font-medium hover:bg-slate-200 disabled:opacity-50"
        >
          {busy === "scan" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          1. 이미지 목록·용량 확인
        </button>
        <button
          type="button"
          onClick={run}
          disabled={busy !== "idle" || rows.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-700 disabled:opacity-50"
        >
          {busy === "run" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          2. 큰 이미지 줄이기 시작
        </button>
        <button
          type="button"
          onClick={runThumbs}
          disabled={busy !== "idle" || rows.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand text-white text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
        >
          {busy === "thumb" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Images className="w-4 h-4" />}
          3. 목록용 작은 사진 만들기
        </button>
        {rows.length > 0 && (
          <span className="text-sm text-slate-500">
            작은 사진 {thumbDone}/{rows.length}장{thumbFail > 0 && ` · 실패 ${thumbFail}장`} ·{" "}
            전체 {rows.length}장 · {formatSize(SKIP_BYTES)} 초과 {bigCount}장 · 완료 {doneCount}장
            {doneCount > 0 && ` · ${formatSize(before)} → ${formatSize(after)}`}
          </span>
        )}
      </div>

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      {rows.length > 0 && (
        <div className="border border-slate-100 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-3 py-2">게시글</th>
                <th className="text-left font-medium px-3 py-2">파일</th>
                <th className="text-right font-medium px-3 py-2">현재</th>
                <th className="text-right font-medium px-3 py-2">줄인 후</th>
                <th className="text-left font-medium px-3 py-2">상태</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.url} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-slate-800">{r.title}</td>
                  <td className="px-3 py-2 text-slate-500 truncate max-w-[10rem]">{r.path}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatSize(r.size)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatSize(r.newSize)}</td>
                  <td className="px-3 py-2">
                    {r.status === "ok" && <span className="text-green-600">완료</span>}
                    {r.status === "skipped" && <span className="text-slate-400">건너뜀</span>}
                    {r.status === "error" && <span className="text-red-600">{r.message}</span>}
                    {r.status === "pending" && <span className="text-slate-400">{r.message ?? "대기"}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
