import { redirect } from "next/navigation";

// Admins live in Settings → Team.
export default function UsersPage() {
  redirect("/admin/settings?tab=team");
}
