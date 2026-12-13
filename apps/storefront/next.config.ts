import type { NextConfig } from "next";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const storefrontDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = join(storefrontDirectory, "../..");

const nextConfig: NextConfig = {
  output: "standalone",
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  turbopack: {
    root: repositoryRoot,
  },
  ...(process.env["MEDUSA_BACKEND_URL"] &&
  process.env["NODE_ENV"] !== "production"
    ? {
        async rewrites() {
          const backendBase = process.env["MEDUSA_BACKEND_URL"]!.replace(
            /\/+$/,
            "",
          );
          return [
            {
              source: "/api/:path*",
              destination: `${backendBase}/:path*`,
            },
          ];
        },
      }
    : {}),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob:",
              "font-src 'self' data:",
              "connect-src 'self'",
              "frame-ancestors 'self'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
      {
        source: "/((?!api|showcase/api|artisan/api|team/api|_next|.*\\.).*)",
        has: [{ type: "header", key: "accept", value: ".*text/html.*" }],
        headers: [
          {
            key: "Cache-Control",
            value:
              "private, no-cache, no-store, max-age=0, must-revalidate, no-transform",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
