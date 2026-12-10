// Retired: bulk screenshot outreach is "Request screenshots only" on the Wrap-ups
// board. Kept as a redirect because the URL is in sent emails and bookmarks.
import { redirect } from "next/navigation";

export default function BulkUploadsPage() {
  redirect("/admin/closeout?mode=shots");
}
