// Add projects: /admin/import?source=csv|pd|new (&view=not-a-project). The page
// itself is AddProjects; this only reads the query so links and the retired URLs
// (/admin/import/pd, /admin/new, /admin/inbox) land on the right source and view.
import AddProjects, { type Source } from "./AddProjects";

export default async function ImportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const source: Source = sp.source === "pd" || sp.source === "new" ? sp.source : "csv";
  return <AddProjects initialSource={source} view={typeof sp.view === "string" ? sp.view : ""} />;
}
