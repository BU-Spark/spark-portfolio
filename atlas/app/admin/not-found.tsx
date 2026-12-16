"use client";
// Not found inside the admin shell (rail stays): notFound() from any /admin page,
// e.g. /admin/projects/<bad id> (and /admin/edit/<bad id>, which redirects there),
// and unknown /admin/* paths via app/admin/[...rest]/page.tsx. Without that
// catch-all an unknown URL would skip this and fall to the public app/not-found.tsx.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LoadState } from "@/components/ui";

export default function AdminNotFound() {
  const project = (usePathname() || "").startsWith("/admin/projects/");
  return (
    <div className="content">
      <LoadState
        status="empty"
        empty={{
          title: "This page isn't in Atlas.",
          body: project ? (
            <>
              That project may have been deleted or merged into another one. Deleted and merged projects stay in{" "}
              <Link className="link" href="/admin/deleted-projects">Deleted projects</Link> for 30 days.
            </>
          ) : (
            "The link may be mistyped or out of date."
          ),
          action: <Link href="/admin" className="btn btn-secondary">Go to Home</Link>,
        }}
      />
    </div>
  );
}
