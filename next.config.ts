import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 서버에서 표지를 그리는 라이브러리와 폰트 (인스타·스레드 게시용)
  serverExternalPackages: ["@napi-rs/canvas"],
  outputFileTracingIncludes: {
    "/api/sns/media/[id]/[file]": ["./assets/fonts/*.woff2"],
  },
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
};

export default nextConfig;
