// Retired: Import from PDs is the "Project briefs (PD)" source on Add projects.
import { redirect } from "next/navigation";

export default function ImportPdRedirect() {
  redirect("/admin/import?source=pd");
}
