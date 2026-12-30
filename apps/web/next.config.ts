import type { NextConfig } from "next";
import path from "path";

const isDev = process.env.NODE_ENV !== "production";
const isVercel = Boolean(process.env.VERCEL);

if (isVercel && !process.env.ROUTING_API_URL) {
  console.warn(
    "[GoTransum] ROUTING_API_URL belum diset di Vercel Environment Variables; proxy /api/* dan /healthz akan mengembalikan HTTP 503."
  );
}

const cspDirectives = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com https://tiles.openfreemap.org",
  "img-src 'self' data: blob: https://tiles.openfreemap.org https://*.basemaps.cartocdn.com https://tile.openstreetmap.org",
  "connect-src 'self' data: blob: https://tiles.openfreemap.org https://*.basemaps.cartocdn.com https://tile.openstreetmap.org",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(isVercel
    ? {}
    : {
        output: "standalone",
        outputFileTracingRoot: path.resolve(__dirname),
      }),
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: cspDirectives },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "geolocation=(self)" },
        ],
      },
    ];
  },
};

export default nextConfig;
