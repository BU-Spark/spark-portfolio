/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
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
