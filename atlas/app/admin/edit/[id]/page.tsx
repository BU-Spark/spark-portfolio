// The edit form merged into the single project page. Kept as a redirect so old
// links and bookmarks keep working.
import { redirect } from "next/navigation";

export default async function EditProjectRedirect({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/admin/projects/${encodeURIComponent(id)}`);
}
