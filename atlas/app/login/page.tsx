// The one sign-in surface, for everyone (design: signin.html). A public page in the
// redesign: .atlas root, the shared public header, no admin chrome — most people
// arriving here are BU viewers, not admins.
//
// It is deliberately dumb: one button, one provider. There is nothing to gate here
// because signing in grants only BU-tier reads; admin authority is resolved
// per-request by actor() and cannot be obtained from this page.
import { Suspense } from "react";
import type { Metadata } from "next";
import LoginClient from "./LoginClient";
import PublicHeader from "@/components/PublicHeader";
import DevLogin from "./DevLogin";
import { devLoginEnabled } from "@/lib/auth-providers";

export const metadata: Metadata = {
  title: "Sign in · BU Spark! project gallery",
  // Signed-in-only views are not for crawlers, and neither is the door to them.
  robots: { index: false, follow: false },
};

export default function LoginPage() {
  return (
    // useSearchParams (for callbackUrl and ?error=) needs a Suspense boundary or
    // Next refuses to build the route.
    <div className="atlas">
      {/* No sign-in link in the header: this is the sign-in page. */}
      <PublicHeader signInHref={null} />
      <Suspense fallback={null}>
        <LoginClient />
        {/* Local verification only: never true in a production build. */}
        {devLoginEnabled() && <DevLogin />}
      </Suspense>
    </div>
  );
}
