import type { NextConfig } from "next";
import path from "path";

const rawRoutingApiUrl = (process.env.ROUTING_API_URL || "http://127.0.0.1:8080").trim();
const routingApiUrl = rawRoutingApiUrl.replace(/\/+$/, "");
const isDev = process.env.NODE_ENV !== "production";
const isVercel = Boolean(process.env.VERCEL);

if (isVercel && !process.env.ROUTING_API_URL) {
  console.warn(
    "[GoTransum] ROUTING_API_URL belum diset di Vercel Environment Variables; rewrite /api/* akan mengarah ke http://127.0.0.1:8080."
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
  ...(isVercel
    ? {}
    : {
        output: "standalone",
        outputFileTracingRoot: path.resolve(__dirname),
      }),
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${routingApiUrl}/api/:path*`,
      },
      {
        source: "/healthz",
        destination: `${routingApiUrl}/healthz`,
      },
    ];
  },
  async headers() {
    return [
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
