"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { KEY_DAYS, PLATFORM_LABEL, summarizeStatus, type SnsAccount, type SnsPlatform, type SnsPost } from "@/lib/sns";
import { cancelSnsPost, connectBuffer, fetchSnsAccounts, fetchSnsPosts } from "@/lib/sns-client";
import SnsStatusBadge from "@/components/admin/SnsStatusBadge";
import SnsTargetList from "@/components/admin/SnsTargetList";

function daysLeft(iso: string) {
  return Math.floor((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

const PLATFORMS = Object.keys(PLATFORM_LABEL) as SnsPlatform[];
const DAY_LABEL: Record<number, string> = { 365: "1년", 90: "90일", 60: "60일", 30: "30일", 7: "7일" };

/** Buffer 키 하나로 인스타·스레드를 함께 연결한다. 키는 서버가 확인하고 금고에 저장한다 */
function BufferCard({ accounts, onChanged }: { accounts: SnsAccount[]; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [days, setDays] = useState<number>(KEY_DAYS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const connected = await connectBuffer(token, days);
      setToken("");
      await onChanged();
      setOpen(false);
      const missing = PLATFORMS.filter((p) => !connected.includes(p)).map((p) => PLATFORM_LABEL[p]);
      if (missing.length) setNotice(`${missing.join("·")} 계정은 Buffer 에 채널이 없어 빼고 연결했어요. Buffer 에 연결한 뒤 키를 다시 붙여넣으면 켜져요.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "연결하지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <ul className="space-y-2">
          {PLATFORMS.map((p) => {
            const account = accounts.find((a) => a.platform === p);
            const left = account?.expiresAt ? daysLeft(account.expiresAt) : null;
            const expired = left !== null && left < 0;
            return (
              <li key={p}>
                <p className="font-medium text-slate-800">{PLATFORM_LABEL[p]}</p>
                <p className={`text-sm ${account && !expired ? "text-emerald-700" : "text-slate-500"}`}>
                  {!account
                    ? "아직 연결하지 않았어요"
                    : expired
                      ? "키 사용 기간이 끝났어요. 새 키로 다시 연결해 주세요"
                      : `@${account.username} 연결됨`}
                </p>
                {/* 키는 자동으로 연장되지 않으므로 끝나기 2주 전부터 알려 준다 */}
                {!expired && left !== null && left <= 14 && (
                  <p className="text-sm text-red-600">키가 {left}일 뒤에 끝나요. 새 키로 다시 연결해 주세요.</p>
                )}
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="shrink-0 px-3 py-2 text-sm rounded-lg border border-slate-200 text-slate-700"
        >
          {open ? "닫기" : accounts.length ? "다시 연결" : "연결하기"}
        </button>
      </div>
      {notice && <p role="status" className="mt-3 text-sm text-slate-600">{notice}</p>}
      {open && (
        <form onSubmit={connect} className="mt-4 space-y-3">
          <p className="text-sm text-slate-600">
            <a
              href="https://publish.buffer.com/settings/api"
              target="_blank"
              rel="noreferrer"
              className="text-brand underline"
            >
              Buffer 의 API 화면
            </a>
            에서 키를 만들어 붙여넣어 주세요. 권한은 모두 켜 두고, 기간은 1년을 고르면 돼요.
          </p>
          <label className="block text-sm text-slate-600">
            Buffer 연결 키
            <input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="여기에만 붙여넣으세요"
              className="block mt-1 w-full px-3 py-2.5 border border-slate-200 rounded-lg"
            />
          </label>
          <label className="block text-sm text-slate-600">
            키를 만들 때 고른 기간
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="block mt-1 w-full px-3 py-2.5 border border-slate-200 rounded-lg bg-white"
            >
              {KEY_DAYS.map((d) => (
                <option key={d} value={d}>
                  {DAY_LABEL[d]}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-slate-500">
            비밀번호와 같은 값이에요. 채팅이나 메모에는 남기지 마세요. 저장한 뒤에는 화면에 다시 보이지 않아요.
          </p>
          <button
            type="submit"
            disabled={busy || !token.trim()}
            className="w-full inline-flex justify-center py-2.5 rounded-lg bg-brand text-white font-medium disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : "확인하고 연결"}
          </button>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </form>
      )}
    </div>
  );
}

export default function AdminSnsPage() {
  const [accounts, setAccounts] = useState<SnsAccount[] | null>(null);
  const [posts, setPosts] = useState<SnsPost[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [a, p] = await Promise.all([fetchSnsAccounts(), fetchSnsPosts()]);
      setAccounts(a);
      setPosts(p);
      setError("");
    } catch {
      setError("예약 정보를 불러오지 못했어요. 화면을 새로고침해 주세요.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // 올리는 중인 것이 있으면 결과가 나올 때까지 가끔 다시 확인한다
  const pending = posts.some((p) =>
    p.targets.some((t) => t.status === "working" || (t.status === "scheduled" && new Date(p.scheduledAt) <= new Date()))
  );
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [pending, load]);

  const cancel = async (post: SnsPost) => {
    if (!confirm(`"${post.title}" 예약을 취소할까요?`)) return;
    try {
      await cancelSnsPost(post.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "취소하지 못했어요.");
    }
  };

  const visible = posts.filter((p) => summarizeStatus([p]));

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <h1 className="text-xl font-semibold text-slate-800 mb-4">SNS 예약</h1>
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      {!accounts && !error && <Loader2 className="w-6 h-6 animate-spin text-slate-400" />}

      {accounts && (
        <>
          <h2 className="text-sm font-medium text-slate-700 mb-2">계정 연결</h2>
          <BufferCard accounts={accounts} onChanged={load} />

          <h2 className="text-sm font-medium text-slate-700 mt-8 mb-2">예약과 올린 글</h2>
          {visible.length === 0 && (
            <p className="text-sm text-slate-500">
              아직 없어요.{" "}
              <Link href="/admin" className="text-brand underline">
                게시글 관리
              </Link>
              에서 글마다 있는 &lsquo;올리기&rsquo;를 눌러 보세요.
            </p>
          )}
          <div className="space-y-4">
            {visible.map((p) => {
              const summary = summarizeStatus([p])!;
              return (
                <div key={p.id}>
                  <div className="flex items-center justify-between gap-3 mb-1.5">
                    <span className="font-medium text-slate-800">{p.title}</span>
                    <SnsStatusBadge summary={summary} />
                  </div>
                  <SnsTargetList post={p} onChanged={load} />
                  {summary.status === "scheduled" && (
                    <div className="mt-1.5 flex gap-4 text-sm">
                      {p.destinationId && (
                        <Link href={`/admin/insta?id=${p.destinationId}`} className="text-brand underline">
                          고치기
                        </Link>
                      )}
                      <button type="button" onClick={() => cancel(p)} className="text-slate-500 underline">
                        예약 취소
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
