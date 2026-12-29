// Gate /admin behind auth using the edge-safe config, and reject oversized
// upload requests before route handlers parse JSON/body.
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import NextAuth from "next-auth";
import { authConfig } from "./auth.config";

const MAX_UPLOAD_CONTENT_LENGTH = 9 * 1024 * 1024; // 9 MiB

// ponytail: kept as middleware.ts (edge), not proxy.ts (Node) — OpenNext on Workers runs edge middleware only.
const { auth } = NextAuth(authConfig);
const authMiddleware = auth as unknown as (
  req: NextRequest,
  event: NextFetchEvent
) => Promise<Response | undefined> | Response | undefined;

export default async function middleware(req: NextRequest, event: NextFetchEvent) {
  const { pathname } = req.nextUrl;
  if (
    req.method === "POST" &&
    (pathname === "/api/upload" || pathname.startsWith("/api/contribute/"))
  ) {
    const rawLen = req.headers.get("content-length");
    if (rawLen !== null) {
      const len = Number(rawLen);
      if (Number.isFinite(len) && len > MAX_UPLOAD_CONTENT_LENGTH) {
        return NextResponse.json({ error: "Image too large" }, { status: 413 });
      }
    }
    return NextResponse.next();
  }
  return authMiddleware(req, event);
}

export const config = {
  matcher: ["/admin/:path*", "/api/upload", "/api/contribute/:path*"],
};
