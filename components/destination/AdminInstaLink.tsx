"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Instagram } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { isAdminEmail } from "@/lib/auth";

/**
 * 관리자로 로그인한 기기에서만 보이는 "인스타·스레드 올리기" 버튼.
 * 로그인 정보는 기기 안(localStorage)에서만 확인하므로 방문자에게는 아무것도 보이지 않고 서버 요청도 없다.
 */
export default function AdminInstaLink({ id }: { id: string }) {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setIsAdmin(!!session && isAdminEmail(session.user.email));
    });
  }, []);

  if (!isAdmin) return null;

  return (
    <div className="mt-4 flex justify-center">
      <Link
        href={`/admin/insta?id=${id}`}
        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg border border-pink-200 bg-pink-50 text-pink-700 hover:bg-pink-100 transition-colors"
      >
        <Instagram className="w-4 h-4" />
        인스타·스레드 올리기 (관리자)
      </Link>
    </div>
  );
}
