// /admin/suggestions/[id]: review one suggested edit (opened from its Home row).
import { notFound } from "next/navigation";
import SuggestionsView from "../SuggestionsView";

export default async function SuggestionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  return <SuggestionsView id={Number(id)} />;
}
