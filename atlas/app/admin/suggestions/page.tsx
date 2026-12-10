// /admin/suggestions: the suggested edits waiting for review. ?id=N (an old link
// shape) goes to that suggestion's own page.
import { redirect } from "next/navigation";
import SuggestionsView from "./SuggestionsView";

export default async function SuggestionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id, view } = await searchParams;
  if (typeof id === "string" && /^\d+$/.test(id)) redirect(`/admin/suggestions/${id}`);
  return <SuggestionsView key={view === "decided" ? "d" : "w"} decided={view === "decided"} />;
}
