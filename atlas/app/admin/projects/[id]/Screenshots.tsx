"use client";
// Screenshots: up to 4, drag (or the Earlier/Later buttons) to order, the first is
// the cover; select one to open the lightbox. Upload fills the next empty slot.
import { useState } from "react";
import ImageSlot from "@/components/ImageSlot";
import Lightbox from "@/components/admin/Lightbox";
import RequestUpload from "@/components/RequestUpload";
import { keyToUrl } from "@/lib/imageClient";
import { MAX_SCREENSHOTS } from "./form";
import { help, textBtn } from "./bits";

const stripes = "repeating-linear-gradient(135deg,var(--line-soft) 0 8px,var(--line) 8px 16px)";
const tag: React.CSSProperties = {
  font: "400 10px var(--mono)", background: "#fff", color: "var(--ink)", padding: "2px 5px", textTransform: "uppercase",
};

export function move<T>(xs: T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= xs.length) return xs;
  const out = [...xs];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

export function Screenshots({ projectId, images, onSet, onAdd, editable, pm, pmEmail, emailReady, onRequested }: {
  projectId: string;
  images: string[];
  onSet: (next: string[]) => void;
  onAdd: (key: string) => void;
  editable: boolean;
  pm: string | null;
  pmEmail: string | null;
  emailReady: boolean;
  onRequested: () => void;
}) {
  const [viewing, setViewing] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const urls = images.map(keyToUrl);
  const labels = images.map((_, i) => (i === 0 ? "cover" : ""));

  return (
    <div>
      <div className="pp-shots">
        {urls.map((src, i) => (
          <div
            key={images[i]}
            draggable={editable}
            onDragStart={(e) => { setDragging(i); e.dataTransfer.effectAllowed = "move"; }}
            onDragOver={(e) => { if (dragging !== null) e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault(); if (dragging !== null) onSet(move(images, dragging, i)); setDragging(null); }}
            onDragEnd={() => setDragging(null)}
            style={{ display: "flex", flexDirection: "column", gap: 6, opacity: dragging === i ? 0.5 : 1 }}
          >
            <button
              type="button"
              onClick={() => setViewing(i)}
              aria-label={`View screenshot ${i + 1}${i === 0 ? ", cover" : ""}`}
              style={{
                position: "relative", aspectRatio: "16 / 10", border: 0, borderRadius: 6, padding: 0, overflow: "hidden",
                background: stripes, cursor: "zoom-in",
                ...(i === 0 ? { outline: "2px solid var(--teal-deep)", outlineOffset: 2 } : {}),
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
              <span style={{ ...tag, position: "absolute", left: 8, bottom: 8 }}>{i + 1}{i === 0 ? " · cover" : ""}</span>
            </button>
            {editable && (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                <button type="button" style={textBtn} disabled={i === 0} onClick={() => onSet(move(images, i, i - 1))}
                  aria-label={`Move screenshot ${i + 1} earlier`}>← Earlier</button>
                <button type="button" style={textBtn} disabled={i === images.length - 1} onClick={() => onSet(move(images, i, i + 1))}
                  aria-label={`Move screenshot ${i + 1} later`}>Later →</button>
                <button type="button" style={{ ...textBtn, color: "var(--danger)" }} onClick={() => onSet(images.filter((_, k) => k !== i))}
                  aria-label={`Delete screenshot ${i + 1}`}>Delete</button>
              </div>
            )}
          </div>
        ))}
        {editable && images.length < MAX_SCREENSHOTS && (
          <ImageSlot
            value={null}
            onChange={(key) => { if (key) onAdd(key); }}
            placeholder="Upload"
            aspectRatio="16 / 10"
            radius={6}
            max={MAX_SCREENSHOTS - images.length}
          />
        )}
      </div>
      {images.length === 0 && !editable && <p style={{ margin: 0, color: "var(--ink-3)" }}>No screenshots yet.</p>}
      {editable && (
        <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 14, flexWrap: "wrap" }}>
          <RequestUpload projectId={projectId} pmName={pm} pmEmail={pmEmail} emailReady={emailReady} onDone={onRequested} />
          <span style={help}>
            Creates a screenshot request for {pm || "the PM"} on the Wrap-ups board. You confirm before the email goes.
          </span>
        </div>
      )}
      {viewing !== null && <Lightbox images={urls} index={viewing} labels={labels} onClose={() => setViewing(null)} />}
    </div>
  );
}
