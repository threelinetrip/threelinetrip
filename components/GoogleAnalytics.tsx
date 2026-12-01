"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { applyNoTrackParam, isDeviceExcluded } from "@/lib/tracking";

/** GA4 측정 ID (공개값). 환경변수가 있으면 그 값을 우선 사용 */
const GA_ID = process.env.NEXT_PUBLIC_GA_ID || "G-WF9SHF9NFT";

/**
 * 구글 애널리틱스(GA4) 로더
 * - 측정 ID: NEXT_PUBLIC_GA_ID 환경변수 또는 기본값
 * - 운영자 기기(관리자 로그인 이력, ?notrack=1)와 관리자·로그인 화면에서는 로드하지 않음
 * - 페이지 이동은 GA4 향상된 측정(브라우저 기록 변경)으로 자동 집계
 */
export default function GoogleAnalytics() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (!GA_ID) return;
    applyNoTrackParam();
    const path = window.location.pathname;
    const isAdminArea = path.startsWith("/admin") || path.startsWith("/login");
    if (!isDeviceExcluded() && !isAdminArea) setEnabled(true);
  }, []);

  if (!GA_ID || !enabled) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
        strategy="afterInteractive"
      />
      <Script id="ga4-init" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${GA_ID}');
        `}
      </Script>
    </>
  );
}
