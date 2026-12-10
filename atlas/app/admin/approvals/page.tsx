// Retired: Home is the only queue (README "Navigation"). Old links land there.
import { redirect } from "next/navigation";

export default function ApprovalsRedirect() {
  redirect("/admin");
}
