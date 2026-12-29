"use client";
// Project image gallery: a hero plus thumbnails, any of which opens full size.
//
// Split out of ProjectView (a server component) because the lightbox needs
// state. Two behaviours differ from the markup it replaces:
//
//   1. Only images that EXIST get a tile. The old grid always rendered three
//      thumbnail slots, so a project with two screenshots showed two striped
//      placeholders, which reads as "broken images" rather than "no more
//      images". A project with none still gets the single striped hero, which
//      is the intended empty state.
//   2. Tiles are buttons. They were plain <img>, so there was no way to see a
//      screenshot at full size — the thing a screenshot exists for.
import { useCallback, useEffect, useRef, useState } from "react";
import { emptyCoverBackground } from "@/lib/colors";
import DisciplineArt from "@/components/DisciplineArt";

export default function ProjectGallery({
  title,
  images,
  color,
  discipline,
  seed,
}: {
  title: string;
  /** Primary discipline (the one the badge shows); picks the empty-cover art. */
  discipline: string;
  images: (string | null)[] | undefined;
  color: string;
  seed: number;
}) {
  const urls = (images ?? []).filter((u): u is string => !!u);
  const [open, setOpen] = useState<number | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const close = useCallback(() => {
    setOpen(null);
    const trigger = lastTriggerRef.current;
    if (trigger) requestAnimationFrame(() => trigger.focus());
  }, []);
  const step = useCallback(
    (delta: number) =>
      setOpen((i) => (i === null ? null : (i + delta + urls.length) % urls.length)),
    [urls.length]
  );

  // Escape closes, arrows move. Bound on document rather than the overlay so it
  // works no matter what the click landed on.
  useEffect(() => {
    if (open === null) return;
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    document.addEventListener("keydown", onKey);
    // The page behind a modal must not scroll; restored on unmount so an early
    // navigation can't leave the body locked.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, close, step]);

  const striped = (index: number, primary: boolean) => {
    const angle = 90 + ((index * 37 + seed) % 4) * 30;
    return {
      width: "100%",
      aspectRatio: primary ? "16 / 9" : "4 / 3",
      borderRadius: primary ? 10 : 7,
      overflow: "hidden" as const,
      background: `repeating-linear-gradient(${angle}deg, color-mix(in oklab, ${color} ${18 - index * 2}%, #fff) 0 14px, color-mix(in oklab, ${color} 7%, #fff) 14px 28px)`,
    };
  };

  if (!urls.length)
    return (
      <div
        style={{
          ...striped(0, true),
          background: emptyCoverBackground(color),
          border: `1px solid color-mix(in oklab, ${color} 14%, #e6e6e6)`,
          display: "grid",
          placeItems: "center",
          alignContent: "center",
          gap: 14,
        }}
      >
        <DisciplineArt discipline={discipline} color={color} width="min(24%, 180px)" />
        <span style={{ fontFamily: "var(--mono)", fontSize: 10.5, letterSpacing: "0.14em", textTransform: "uppercase", color: `color-mix(in oklab, ${color} 60%, #555)` }}>
          No screenshot yet
        </span>
      </div>
    );

  const tile = (url: string, index: number, primary: boolean) => (
    <button
      key={url}
      type="button"
      onClick={(e) => {
        lastTriggerRef.current = e.currentTarget;
        setOpen(index);
      }}
      title="Click to view full size"
      style={{
        display: "block",
        padding: 0,
        border: "none",
        background: "none",
        cursor: "zoom-in",
        width: "100%",
        aspectRatio: primary ? "16 / 9" : "4 / 3",
        borderRadius: primary ? 10 : 7,
        overflow: "hidden",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={`${title} screenshot ${index + 1}`}
        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
      />
    </button>
  );

  return (
    <>
      {tile(urls[0], 0, true)}
      {urls.length > 1 && (
        <div
          style={{
            display: "grid",
            // Match the widths the old fixed 3-column grid produced, so two
            // thumbnails don't stretch to half the page each.
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: 6,
            marginTop: 6,
          }}
        >
          {urls.slice(1).map((u, i) => tile(u, i + 1, false))}
        </div>
      )}

      {open !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${title} screenshot ${open + 1} of ${urls.length}`}
          onClick={close}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1000,
            background: "rgba(16,19,22,0.88)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "64px 56px 56px",
            cursor: "zoom-out",
          }}
        >
          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Close lightbox"
            onClick={(e) => {
              e.stopPropagation();
              close();
            }}
            style={{
              position: "fixed",
              top: 16,
              right: 16,
              zIndex: 1001,
              width: 44,
              height: 44,
              borderRadius: "50%",
              border: "1px solid rgba(255,255,255,0.28)",
              background: "rgba(16,19,22,0.78)",
              color: "#fff",
              fontSize: 20,
              lineHeight: 1,
              cursor: "pointer",
              display: "grid",
              placeItems: "center",
            }}
          >
            ✕
          </button>
          {urls.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous screenshot"
                onClick={(e) => {
                  e.stopPropagation();
                  step(-1);
                }}
                style={{
                  position: "fixed",
                  left: 14,
                  top: "50%",
                  transform: "translateY(-50%)",
                  zIndex: 1001,
                  width: 44,
                  height: 44,
                  borderRadius: "50%",
                  border: "1px solid rgba(255,255,255,0.28)",
                  background: "rgba(16,19,22,0.78)",
                  color: "#fff",
                  fontSize: 24,
                  lineHeight: 1,
                  cursor: "pointer",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                ‹
              </button>
              <button
                type="button"
                aria-label="Next screenshot"
                onClick={(e) => {
                  e.stopPropagation();
                  step(1);
                }}
                style={{
                  position: "fixed",
                  right: 14,
                  top: "50%",
                  transform: "translateY(-50%)",
                  zIndex: 1001,
                  width: 44,
                  height: 44,
                  borderRadius: "50%",
                  border: "1px solid rgba(255,255,255,0.28)",
                  background: "rgba(16,19,22,0.78)",
                  color: "#fff",
                  fontSize: 24,
                  lineHeight: 1,
                  cursor: "pointer",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                ›
              </button>
            </>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={urls[open]}
            alt={`${title} screenshot ${open + 1}`}
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: "100%",
              maxHeight: "100%",
              objectFit: "contain",
              borderRadius: 6,
              cursor: "default",
              boxShadow: "0 18px 50px rgba(0,0,0,0.5)",
            }}
          />
          {urls.length > 1 && (
            <div
              style={{
                position: "fixed",
                bottom: 18,
                left: "50%",
                transform: "translateX(-50%)",
                color: "#fff",
                font: "12.5px/1 var(--mono, ui-monospace), monospace",
                letterSpacing: "0.08em",
                opacity: 0.85,
                whiteSpace: "nowrap",
              }}
            >
              {open + 1} / {urls.length}
            </div>
          )}
        </div>
      )}
    </>
  );
}
