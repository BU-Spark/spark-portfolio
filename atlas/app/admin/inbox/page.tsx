// Retired: the import inbox is step 3 of Add projects, "Needs matching". Its
// Dismissed tab is the "Not a project" list there.
import { redirect } from "next/navigation";

export default async function InboxRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { status } = await searchParams;
  redirect(status === "dismissed" ? "/admin/import?view=not-a-project#not-a-project" : "/admin/import#match");
}
