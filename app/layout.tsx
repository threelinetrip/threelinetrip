import type { Metadata, Viewport } from "next";
import { Noto_Sans_KR } from "next/font/google";
import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import GoogleAnalytics from "@/components/GoogleAnalytics";
import { SITE_INTRO, SITE_TAGLINE, SITE_URL } from "@/constants/site";

const notoSansKR = Noto_Sans_KR({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-noto-sans-kr",
});

const TITLE = SITE_TAGLINE;
const DESCRIPTION = SITE_INTRO;
const OG_IMAGE = `${SITE_URL}/og-image.jpg?v=3`;

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

export const metadata: Metadata = {
  // 상대 경로를 절대 경로로 자동 변환하는 기준 URL
  metadataBase: new URL(SITE_URL),
  title: {
    default: TITLE,
    template: "%s | 세줄여행",
  },
  description: DESCRIPTION,
  keywords: ["여행", "국내여행", "여행지 추천", "세줄여행", "대한민국 여행"],
  authors: [{ name: "세줄여행" }],
  openGraph: {
    type: "website",
    locale: "ko_KR",
    url: SITE_URL,
    siteName: "세줄여행",
    title: TITLE,
    description: DESCRIPTION,
    images: [
      {
        url: OG_IMAGE,           // https://www.thlt.kr/og-image.png
        width: 1200,
        height: 630,
        alt: TITLE,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className={notoSansKR.variable}>
      <body className="antialiased min-h-screen bg-white text-slate-900 font-sans">
        <Header />
        {children}
        <Footer />
        <GoogleAnalytics />
      </body>
    </html>
  );
}
