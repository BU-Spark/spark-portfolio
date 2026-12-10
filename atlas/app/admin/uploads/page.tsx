// Retired. Its two tabs moved: "Bulk outreach" is "Request screenshots only" on the
// Wrap-ups board; screenshot review is a Home row that opens the Review page.
// Kept as a redirect because the URL is in sent emails and bookmarks.
import { redirect } from "next/navigation";

export default async function UploadsPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  redirect(tab === "bulk" ? "/admin/closeout?mode=shots" : "/admin");
}
