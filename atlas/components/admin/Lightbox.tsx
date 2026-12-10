"use client";
// Full-size screenshot viewer: "2 OF 3 · COVER", Close (Esc), ← → buttons and arrow
// keys. Pass `images` + `index` for a set, or just `src` for one image (the uploads
// review page). Focus moves into the dialog and back to the opener on close.
import { useEffect, useRef, useState } from "react";

const ghost: React.CSSProperties = {
  background: "transparent", color: "#fff", border: "1px solid rgba(255,255,255,.4)", borderRadius: 6,
  font: "500 14px var(--body)", cursor: "pointer",
};

export default function Lightbox({
  src,
  alt = "",
  images,
  index = 0,
  labels,
  onClose,
}: {
  src?: string;
  alt?: string;
  images?: string[];
  index?: number;
  /** Optional caption per image, e.g. "cover". */
  labels?: string[];
  onClose: () => void;
}) {
  const list = images?.length ? images : src ? [src] : [];
  const [i, setI] = useState(Math.min(Math.max(index, 0), Math.max(list.length - 1, 0)));
  const closeRef = useRef<HTMLButtonElement>(null);
  const n = list.length;
  const many = n > 1;
  const step = (d: number) => setI((k) => (k + d + n) % n);
  // Latest onClose without re-running the effect (which would steal focus) when a
  // parent passes a fresh arrow each render.
  const closeFn = useRef(onClose);
  closeFn.current = onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeFn.current();
      else if (n > 1 && e.key === "ArrowLeft") setI((k) => (k - 1 + n) % n);
      else if (n > 1 && e.key === "ArrowRight") setI((k) => (k + 1) % n);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, [n]);

  if (!list.length) return null;
  const caption = labels?.[i];
  const name = `Screenshot ${i + 1} of ${list.length}`;
  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 24, background: "rgba(16,32,29,.6)" }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={alt || name}
        onClick={(e) => e.stopPropagation()}
        style={{ width: "min(1200px, 100%)", background: "var(--ink)", borderRadius: 10, padding: 20, color: "#fff", boxSizing: "border-box" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 12 }}>
          <span style={{ font: "400 12px var(--mono)", textTransform: "uppercase" }}>
            {i + 1} of {list.length}{caption ? ` · ${caption}` : ""}
          </span>
          <button ref={closeRef} type="button" onClick={onClose} style={{ ...ghost, height: 36, padding: "0 14px" }}>
            Close (Esc)
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: many ? "44px minmax(0,1fr) 44px" : "minmax(0,1fr)", gap: 12, alignItems: "center" }}>
          {many && (
            <button type="button" aria-label="Previous screenshot" onClick={() => step(-1)} style={{ ...ghost, width: 44, height: 44, fontSize: 16 }}>←</button>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={list[i]}
            alt={alt || name}
            style={{ width: "100%", maxHeight: "78vh", objectFit: "contain", borderRadius: 4, display: "block", background: "#000" }}
          />
          {many && (
            <button type="button" aria-label="Next screenshot" onClick={() => step(1)} style={{ ...ghost, width: 44, height: 44, fontSize: 16 }}>→</button>
          )}
        </div>
      </div>
    </div>
  );
}
