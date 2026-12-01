import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "ydjhcwkftyjmclbnwvbm.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
  /**
   * 채널별 짧은 유입 링크 → 출처(utm_source)가 붙은 주소로 이동
   * 예: 인스타 프로필에는 thlt.kr/ig 만 노출
   */
  async redirects() {
    return [
      {
        source: "/ig",
        destination: "/?utm_source=instagram&utm_medium=social",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
