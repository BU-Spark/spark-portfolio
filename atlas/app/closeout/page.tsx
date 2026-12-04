// Old address of the PM wrap-up page. Kept so links already shared keep working.
import { redirect } from "next/navigation";

export default function CloseoutRedirect() {
  redirect("/wrap-up");
}
