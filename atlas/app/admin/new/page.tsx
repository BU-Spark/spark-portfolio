// Retired: adding a project by hand is the "Type one in" source on Add projects.
import { redirect } from "next/navigation";

export default function NewProjectRedirect() {
  redirect("/admin/import?source=new");
}
