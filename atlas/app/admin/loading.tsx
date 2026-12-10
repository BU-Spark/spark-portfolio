// Shown inside the admin shell (the rail stays) while a page's server work runs.
import { Skeleton } from "@/components/ui/LoadState";

export default function AdminLoading() {
  return (
    <div className="content">
      <Skeleton />
    </div>
  );
}
