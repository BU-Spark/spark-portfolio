"use client";
// Screenshots to keep and order, shared by the wrap-up review and the
// screenshot-request review. Keep up to 4; the first kept is the gallery cover.
import type { CSSProperties } from "react";
import { keyToUrl } from "@/lib/imageClient";
import { moveKeep, shotOrder, SHOT_CAP, toggleKeep } from "@/lib/review";
import { Tag } from "@/components/ui";

const arrow: CSSProperties = { width: 36, height: 36, padding: 0, flex: "none" };
const stripes = "repeating-linear-gradient(135deg,var(--line-soft) 0 8px,var(--line) 8px 16px)";

export function Shots({
  all,
  keep,
  onKeep,
  fresh,
  disabled = false,
  idPrefix = "sh",
}: {
  /** Every screenshot that may be kept (the PM's uploads and the project's current ones). */
  all: string[];
  keep: string[];
  onKeep: (next: string[]) => void;
  /** Keys the PM just sent; marked "New" when the project already had others. */
  fresh?: ReadonlySet<string>;
  disabled?: boolean;
  idPrefix?: string;
}) {
  const order = shotOrder(all, keep);
  const full = keep.length >= SHOT_CAP;
  const markNew = !!fresh && all.some((k) => !fresh.has(k));
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 16, paddingTop: 16 }}>
        {order.map((k, n) => {
          const i = keep.indexOf(k);
          const kept = i >= 0;
          const id = `${idPrefix}-${n}`;
          return (
            <div key={k} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ position: "relative", aspectRatio: "16 / 10", borderRadius: 6, overflow: "hidden", background: stripes, opacity: kept ? 1 : 0.5 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={keyToUrl(k)} alt={kept ? `Screenshot ${i + 1}` : "Screenshot left out"} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                {markNew && fresh?.has(k) && (
                  <span style={{ position: "absolute", left: 8, bottom: 8 }}><Tag tone="neutral">New</Tag></span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  id={id}
                  type="checkbox"
                  checked={kept}
                  disabled={disabled || (!kept && full)}
                  onChange={() => onKeep(toggleKeep(keep, k))}
                  style={{ width: 16, height: 16, accentColor: "var(--teal-deep)", margin: 0 }}
                />
                <label htmlFor={id} style={{ color: kept ? "var(--ink)" : "var(--ink-3)" }}>{kept ? "Keep" : "Left out"}</label>
                <span style={{ flex: 1 }} />
                {kept && (
                  <>
                    <button type="button" className="btn btn-secondary" style={arrow} aria-label="Move earlier"
                      disabled={disabled || i === 0} onClick={() => onKeep(moveKeep(keep, k, -1))}>←</button>
                    <span style={{ font: "500 12px var(--mono)", whiteSpace: "nowrap" }}>{i === 0 ? "1 · COVER" : i + 1}</span>
                    <button type="button" className="btn btn-secondary" style={arrow} aria-label="Move later"
                      disabled={disabled || i === keep.length - 1} onClick={() => onKeep(moveKeep(keep, k, 1))}>→</button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {!disabled && full && order.length > SHOT_CAP && (
        <p style={{ margin: "10px 0 0", fontSize: 13, color: "var(--ink-3)" }}>
          {SHOT_CAP} kept, the most the gallery shows. Untick one to keep a different one.
        </p>
      )}
    </>
  );
}
