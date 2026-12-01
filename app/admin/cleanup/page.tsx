"use client";

import { useState } from "react";
import { Loader2, Search, Trash2, Undo2, Eraser } from "lucide-react";
import { BUCKET, fetchAllDestinations, supabase } from "@/lib/supabase";

/** 폴더 접두사 */
const ORIGINAL_DIR = "original"; // 이미지 정리 때 보관한 원본
const TRASH_DIR = "trash"; // 쓰지 않는 파일을 옮겨 두는 곳(복구 가능)
/** 방금 올린 파일은 글 저장 전일 수 있으므로 이 시간(시간 단위) 안의 파일은 건드리지 않음 */
const RECENT_HOURS = 24;

const MARKER = `/storage/v1/object/public/${BUCKET}/`;

interface FileInfo {
  path: string;
  size: number;
  createdAt: string | null;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)}MB`;
  return `${Math.round(bytes / 1024)}KB`;
}

function toPath(url: string): string | null {
  const idx = url.indexOf(MARKER);
  if (idx === -1) return null;
  return decodeURIComponent(url.slice(idx + MARKER.length).split("?")[0]);
}

/** 폴더 하나의 파일을 전부 조회 (100개씩 페이지 처리). 하위 폴더는 들어가지 않음 */
async function listFolder(folder: string): Promise<FileInfo[]> {
  const result: FileInfo[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.storage.from(BUCKET).list(folder, {
      limit: 100,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw new Error(`목록 조회 실패: ${error.message}`);
    const items = data ?? [];
    for (const it of items) {
      // 폴더는 id 가 없음
      if (!it.id) continue;
      const meta = (it.metadata ?? {}) as { size?: number };
      result.push({
        path: folder ? `${folder}/${it.name}` : it.name,
        size: Number(meta.size ?? 0),
        createdAt: it.created_at ?? null,
      });
    }
    if (items.length < 100) break;
  }
  return result;
}

export default function AdminCleanupPage() {
  const [busy, setBusy] = useState<"idle" | "scan" | "move" | "empty">("idle");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [unused, setUnused] = useState<FileInfo[] | null>(null);
  const [recentCount, setRecentCount] = useState(0);
  const [usedCount, setUsedCount] = useState(0);
  const [backupSize, setBackupSize] = useState(0);
  const [trash, setTrash] = useState<FileInfo[] | null>(null);

  const scan = async () => {
    setBusy("scan");
    setError("");
    setNotice("");
    try {
      // 1) 게시글에서 쓰고 있는 파일 경로 모으기
      const destinations = await fetchAllDestinations();
      const used = new Set<string>();
      for (const d of destinations) {
        for (const url of d.imageUrls) {
          const p = toPath(url);
          if (p) used.add(p);
        }
      }

      // 2) 저장소 파일 목록
      const [rootFiles, originals, trashed] = await Promise.all([
        listFolder(""),
        listFolder(ORIGINAL_DIR),
        listFolder(TRASH_DIR),
      ]);

      // 3) 쓰이지 않는 파일 = 게시글에 없는 파일 (최근 업로드는 제외)
      const cutoff = Date.now() - RECENT_HOURS * 60 * 60 * 1000;
      let recent = 0;
      const candidates: FileInfo[] = [];
      for (const f of rootFiles) {
        if (used.has(f.path)) continue;
        if (f.createdAt && new Date(f.createdAt).getTime() > cutoff) {
          recent++;
          continue;
        }
        candidates.push(f);
      }

      setUnused(candidates);
      setRecentCount(recent);
      setUsedCount(rootFiles.filter((f) => used.has(f.path)).length);
      setBackupSize(originals.reduce((a, f) => a + f.size, 0));
      setTrash(trashed);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("idle");
    }
  };

  /** 쓰이지 않는 파일을 trash/ 로 이동 (삭제가 아니라 이동이라 되돌릴 수 있음) */
  const moveToTrash = async () => {
    if (!unused || unused.length === 0) return;
    const total = unused.reduce((a, f) => a + f.size, 0);
    if (!window.confirm(`${unused.length}개 파일(${formatSize(total)})을 휴지통 폴더로 옮길까요?\n삭제가 아니라 이동이라 나중에 되돌릴 수 있어요.`)) return;

    setBusy("move");
    setError("");
    setNotice("");
    let ok = 0;
    const failed: string[] = [];
    for (const f of unused) {
      const { error: moveErr } = await supabase.storage.from(BUCKET).move(f.path, `${TRASH_DIR}/${f.path}`);
      if (moveErr) failed.push(`${f.path}: ${moveErr.message}`);
      else ok++;
    }
    setNotice(`${ok}개를 휴지통으로 옮겼습니다.${failed.length ? ` 실패 ${failed.length}개` : ""}`);
    if (failed.length) setError(failed.slice(0, 3).join("\n"));
    setBusy("idle");
    await scan();
  };

  /** 휴지통 폴더를 완전히 비움 (되돌릴 수 없음) */
  const emptyTrash = async () => {
    if (!trash || trash.length === 0) return;
    const total = trash.reduce((a, f) => a + f.size, 0);
    if (!window.confirm(`휴지통의 ${trash.length}개 파일(${formatSize(total)})을 완전히 삭제할까요?\n이 작업은 되돌릴 수 없어요.`)) return;

    setBusy("empty");
    setError("");
    setNotice("");
    try {
      for (let i = 0; i < trash.length; i += 100) {
        const chunk = trash.slice(i, i + 100).map((f) => f.path);
        const { error: rmErr } = await supabase.storage.from(BUCKET).remove(chunk);
        if (rmErr) throw new Error(`삭제 실패: ${rmErr.message}`);
      }
      setNotice(`${trash.length}개를 완전히 삭제했습니다.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("idle");
      await scan();
    }
  };

  /** 휴지통의 파일을 원래 위치로 복구 */
  const restoreAll = async () => {
    if (!trash || trash.length === 0) return;
    setBusy("move");
    setError("");
    setNotice("");
    let ok = 0;
    const failed: string[] = [];
    for (const f of trash) {
      const original = f.path.slice(TRASH_DIR.length + 1);
      const { error: moveErr } = await supabase.storage.from(BUCKET).move(f.path, original);
      if (moveErr) failed.push(`${f.path}: ${moveErr.message}`);
      else ok++;
    }
    setNotice(`${ok}개를 원래 위치로 되돌렸습니다.${failed.length ? ` 실패 ${failed.length}개` : ""}`);
    if (failed.length) setError(failed.slice(0, 3).join("\n"));
    setBusy("idle");
    await scan();
  };

  const unusedTotal = unused?.reduce((a, f) => a + f.size, 0) ?? 0;
  const trashTotal = trash?.reduce((a, f) => a + f.size, 0) ?? 0;

  return (
    <main className="max-w-5xl mx-auto px-4 py-8">
      <h1 className="text-xl font-bold text-slate-900 mb-2">안 쓰는 파일 정리</h1>
      <p className="text-sm text-slate-500 mb-6 leading-relaxed">
        어떤 게시글에도 쓰이지 않는 사진·동영상을 찾아 <code className="px-1 bg-slate-100 rounded">{TRASH_DIR}/</code>{" "}
        폴더로 옮깁니다. 삭제가 아니라 이동이라 되돌릴 수 있고, 사이트에서 쓰는 파일과 이미지 정리 때 보관한{" "}
        <code className="px-1 bg-slate-100 rounded">{ORIGINAL_DIR}/</code> 원본은 건드리지 않습니다. 최근 {RECENT_HOURS}시간 안에
        올린 파일은 글 저장 전일 수 있어 제외합니다.
      </p>

      <button
        type="button"
        onClick={scan}
        disabled={busy !== "idle"}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-100 text-slate-800 text-sm font-medium hover:bg-slate-200 disabled:opacity-50 mb-6"
      >
        {busy === "scan" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
        파일 검사하기
      </button>

      {notice && <p className="mb-3 text-sm text-green-700">{notice}</p>}
      {error && <p className="mb-3 text-sm text-red-600 whitespace-pre-line">{error}</p>}

      {unused && (
        <section className="mb-10">
          <p className="text-sm text-slate-600 mb-3">
            사용 중 {usedCount}개 · 원본 보관 {formatSize(backupSize)} · 최근 업로드라 제외 {recentCount}개
          </p>
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <h2 className="font-semibold text-slate-900">
              쓰이지 않는 파일 {unused.length}개 ({formatSize(unusedTotal)})
            </h2>
            <button
              type="button"
              onClick={moveToTrash}
              disabled={busy !== "idle" || unused.length === 0}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-700 disabled:opacity-50"
            >
              {busy === "move" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              휴지통으로 이동
            </button>
          </div>
          {unused.length > 0 && (
            <div className="border border-slate-100 rounded-xl overflow-hidden max-h-96 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-500 sticky top-0">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">파일</th>
                    <th className="text-right font-medium px-3 py-2">용량</th>
                    <th className="text-left font-medium px-3 py-2">올린 날짜</th>
                  </tr>
                </thead>
                <tbody>
                  {unused.map((f) => (
                    <tr key={f.path} className="border-t border-slate-100">
                      <td className="px-3 py-2 text-slate-700 truncate max-w-[16rem]">{f.path}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatSize(f.size)}</td>
                      <td className="px-3 py-2 text-slate-500">
                        {f.createdAt ? new Date(f.createdAt).toLocaleDateString("ko-KR") : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {trash && trash.length > 0 && (
        <section>
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <h2 className="font-semibold text-slate-900">
              휴지통 {trash.length}개 ({formatSize(trashTotal)})
            </h2>
            <button
              type="button"
              onClick={restoreAll}
              disabled={busy !== "idle"}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 text-slate-800 text-sm font-medium hover:bg-slate-200 disabled:opacity-50"
            >
              <Undo2 className="w-4 h-4" />
              전부 되돌리기
            </button>
            <button
              type="button"
              onClick={emptyTrash}
              disabled={busy !== "idle"}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700 disabled:opacity-50"
            >
              {busy === "empty" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eraser className="w-4 h-4" />}
              휴지통 비우기(완전 삭제)
            </button>
          </div>
          <p className="text-sm text-slate-500">
            옮긴 뒤 며칠간 사이트에 깨진 이미지가 없는지 확인하고 비우는 걸 권장합니다.
          </p>
        </section>
      )}
    </main>
  );
}
