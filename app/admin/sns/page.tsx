"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { PLATFORM_LABEL, summarizeStatus, type SnsAccount, type SnsPlatform, type SnsPost } from "@/lib/sns";
import { cancelSnsPost, connectSnsAccount, fetchSnsAccounts, fetchSnsPosts } from "@/lib/sns-client";
import SnsStatusBadge from "@/components/admin/SnsStatusBadge";
import SnsTargetList from "@/components/admin/SnsTargetList";

function daysLeft(iso: string) {
  return Math.floor((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

/** 계정 하나 연결: 연결 코드(토큰)를 붙여넣으면 서버가 확인하고 금고에 저장한다 */
function AccountCard({ platform, account, onChanged }: {
  platform: SnsPlatform;
  account?: SnsAccount;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const left = account?.expiresAt ? daysLeft(account.expiresAt) : null;
  const expired = left !== null && left < 0;
  // 자동 연장이 안 되는 연결은 끝나기 2주 전부터 알려 준다
  const warning = !account || expired
    ? ""
    : account.error
      ? `${account.error} (${left}일 남음)`
      : !account.renewable && left !== null && left <= 14
        ? `연결이 ${left}일 뒤에 끝나요. 새 코드로 다시 연결해 주세요.`
        : "";

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await connectSnsAccount(platform, token);
      setToken("");
      setOpen(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "연결하지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-medium text-slate-800">{PLATFORM_LABEL[platform]}</p>
          <p className={`text-sm ${account && !expired && !warning ? "text-emerald-700" : "text-slate-500"}`}>
            {!account
              ? "아직 연결하지 않았어요"
              : expired
                ? "연결이 만료됐어요. 다시 연결해 주세요"
                : `@${account.username} 연결됨`}
          </p>
          {warning && <p className="text-sm text-red-600">{warning}</p>}
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="shrink-0 px-3 py-2 text-sm rounded-lg border border-slate-200 text-slate-700"
        >
          {open ? "닫기" : account ? "다시 연결" : "연결하기"}
        </button>
      </div>
      {open && (
        <form onSubmit={connect} className="mt-3">
          <label className="block text-sm text-slate-600">
            Meta 개발자 화면에서 복사한 연결 코드(액세스 토큰)
            <input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="여기에만 붙여넣으세요"
              className="block mt-1 w-full px-3 py-2.5 border border-slate-200 rounded-lg"
            />
          </label>
          <p className="mt-1 text-xs text-slate-500">
            비밀번호와 같은 값이에요. 채팅이나 메모에는 남기지 마세요. 저장한 뒤에는 화면에 다시 보이지 않아요.
          </p>
          <button
            type="submit"
            disabled={busy || !token.trim()}
            className="mt-2 w-full inline-flex justify-center py-2.5 rounded-lg bg-brand text-white font-medium disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : "확인하고 연결"}
          </button>
          {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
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
          <div className="space-y-2">
            {(["instagram", "threads"] as const).map((p) => (
              <AccountCard key={p} platform={p} account={accounts.find((a) => a.platform === p)} onChanged={load} />
            ))}
          </div>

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
