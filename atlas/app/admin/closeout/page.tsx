// Wrap-ups board, /admin/closeout. The board reads ?term= and ?mode=shots from the
// URL (useSearchParams), which needs a Suspense boundary to prerender.
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import WrapUpsBoard from "./WrapUpsBoard";

export default function CloseoutPage() {
  return (
    <Suspense fallback={<div className="content"><Skeleton label="Loading wrap-ups…" /></div>}>
      <WrapUpsBoard />
    </Suspense>
  );
}
