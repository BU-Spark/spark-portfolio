"use client";
// "Who was told" result card. Stays on the page until the next action; never a
// toast. Teal tint when someone was emailed; neutral with the link and a Copy
// button when nobody was; red (role=alert) when something failed.
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Clipboard write with the textarea fallback for non-secure contexts. */
export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    document.body.removeChild(ta);
    return ok;
  }
}

/** Secondary button that copies `value`; reads "Copied" for 2.5s. */
export function CopyLinkButton({ value, label = "Copy link" }: { value: string; label?: string }) {
  const [done, setDone] = useState<"" | "ok" | "fail">("");
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);
  return (
    <button
      type="button"
      className="btn btn-secondary"
      onClick={async () => {
        setDone((await copyText(value)) ? "ok" : "fail");
        if (t.current) clearTimeout(t.current);
        t.current = setTimeout(() => setDone(""), 2500);
      }}
    >
      {done === "ok" ? "Copied" : done === "fail" ? "Copy failed: select the link" : label}
    </button>
  );
}

export function ResultCard({
  title,
  children,
  link,
  tone,
}: {
  /** Bold first line, e.g. "Sent back. R. Haddad was emailed." */
  title: ReactNode;
  /** Detail line(s) under the title. */
  children?: ReactNode;
  /** When nobody was emailed: the link to send by hand. Renders "Send them this
   *  link: …" and a Copy link button, and makes the card neutral. */
  link?: string;
  /** Override the tone. Default: "neutral" when `link` is given, else "success". */
  tone?: "success" | "neutral" | "error";
}) {
  const t = tone ?? (link ? "neutral" : "success");
  const colours = {
    success: { background: "var(--teal-tint)", color: "var(--teal-ink)" },
    neutral: { background: "var(--line-soft)", color: "var(--ink)" },
    error: { background: "var(--red-fill)", color: "var(--red-ink)" },
  }[t];
  return (
    <div
      role={t === "error" ? "alert" : "status"}
      style={{
        display: "grid",
        gridTemplateColumns: link ? "24px minmax(0,1fr) auto" : "24px minmax(0,1fr)",
        gap: 12, alignItems: link ? "center" : "start",
        padding: "16px 20px", borderRadius: 8, ...colours,
      }}
    >
      <span aria-hidden="true">{t === "error" ? "✕" : "✓"}</span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600 }}>{title}</div>
        {children != null && <div>{children}</div>}
        {link && (
          <div style={{ overflowWrap: "anywhere" }}>
            Send them this link: <code style={{ font: "400 13px var(--mono)" }}>{link}</code>
          </div>
        )}
      </div>
      {link && <CopyLinkButton value={link} />}
    </div>
  );
}
