/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
        ],
      },
      {
        source: "/contribute/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: "/admin/closeout/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
  // Retired /admin/uploads (README: old URLs redirect). Screenshot review is now
  // /admin/closeout/{token}, reached from its Home row. The "Bulk outreach" tab
  // (?tab=bulk) stays on the page until the Wrap-ups board's "Request screenshots
  // only" replaces it; that page then redirects it.
  async redirects() {
    return [
      {
        source: "/admin/uploads",
        has: [{ type: "query", key: "token", value: "(?<token>[A-Za-z0-9-]+)" }],
        destination: "/admin/closeout/:token",
        permanent: false,
      },
      {
        source: "/admin/uploads",
        missing: [{ type: "query", key: "tab", value: "bulk" }],
        destination: "/admin",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
