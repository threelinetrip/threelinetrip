import Image from "next/image";
import Link from "next/link";

const INSTAGRAM_URL = "https://www.instagram.com/threelinetrip/";

/** 사이트 공통 푸터: 사이트 소개 한 줄 + 인스타그램 */
export default function Footer() {
  return (
    <footer className="mt-8 border-t border-slate-100 bg-slate-50">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <Image src="/logo.svg?v=2" alt="" width={28} height={28} className="h-7 w-7 mt-0.5" />
          <div>
            <p className="font-extrabold text-brand">세줄여행</p>
            <p className="text-sm text-slate-600">직접 다녀온 국내 여행지를 세 줄로 정리합니다.</p>
            <Link href="/region" className="mt-1 inline-block text-sm text-slate-700 underline underline-offset-2 hover:text-slate-900">
              지역별 가볼만한곳
            </Link>
          </div>
        </div>
        <a
          href={INSTAGRAM_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-full bg-brand text-white text-sm font-semibold hover:bg-brand-dark transition-colors self-start sm:self-auto"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="3" width="18" height="18" rx="5" />
            <circle cx="12" cy="12" r="4" />
            <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
          </svg>
          새 여행지 소식은 인스타그램에서
        </a>
      </div>
    </footer>
  );
}
