// Old address of the PM wrap-up page. Kept so links already shared keep working;
// ?term= (admins only, checked there) and ?e= (a start refusal) carry over.
import { redirect } from "next/navigation";

export default async function CloseoutRedirect({
  searchParams,
}: {
  searchParams: Promise<{ term?: string; e?: string }>;
}) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  if (sp.term) q.set("term", sp.term);
  if (sp.e) q.set("e", sp.e);
  const qs = q.toString();
  redirect(qs ? `/wrap-up?${qs}` : "/wrap-up");
}
