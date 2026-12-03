import { redirect } from "next/navigation";

// Admins now lives in Settings → Admins tab.
export default function UsersPage() {
  redirect("/admin/settings?tab=admins");
}
