"use client";

// "Discard draft…" on a PM's own unsubmitted wrap-up. Confirms first (it deletes for
// good), then posts the plain form to /api/closeout/discard, which 303s back here.
import { useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui";

export default function DiscardButton({ token, title, images }: { token: string; title: string; images: number }) {
  const form = useRef<HTMLFormElement>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const shots = images === 1 ? "1 uploaded screenshot are" : `${images} uploaded screenshots are`;
  return (
    <form ref={form} method="post" action="/api/closeout/discard" style={{ display: "inline" }}>
      <input type="hidden" name="token" value={token} />
      <button type="button" className="pm-tlink danger" style={{ fontWeight: 400 }} onClick={() => setAsking(true)}>
        Discard draft…
      </button>
      <ConfirmDialog
        open={asking}
        title={`Discard your draft for ${title}?`}
        body={`${images > 0 ? `Everything you typed and ${shots}` : "Everything you typed is"} deleted (permanent). Nobody is emailed. You can start again any time.`}
        confirmLabel="Discard draft"
        cancelLabel="Keep it"
        danger
        busy={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setBusy(true);
          form.current?.submit();
        }}
      />
    </form>
  );
}
