// Unknown /admin/* paths: route them into the admin segment so app/admin/not-found.tsx
// (inside the shell) answers, not the public app/not-found.tsx. Real routes win over
// a catch-all, so this only ever sees paths nothing else matches.
import { notFound } from "next/navigation";

export default function AdminUnknown() {
  notFound();
}
