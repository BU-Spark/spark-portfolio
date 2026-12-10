"use client";
// Screenshots on a wrap-up or screenshot-request link: up to 4, the first is the
// cover, each upload shows its progress. Images live on the link (not in the
// draft), and the server's array is the truth: every add and delete answers with it.
//
// Uploads run one at a time on purpose: the token endpoint appends against the cap
// atomically, and parallel posts would race for the last slot. XHR, not fetch, so
// the tile can show how much of the file has gone.
import { useEffect, useId, useRef, useState } from "react";
import { toDataUrl } from "@/components/ImageSlot";
import { keyToUrl } from "@/lib/imageClient";

export const SHOT_CAP = 4; // UPLOAD_REQ_CAP
const ACCEPT = ["image/png", "image/jpeg", "image/webp", "image/avif"];

interface Pending { id: number; name: string; pct: number }

function post(endpoint: string, dataUrl: string, onPct: (n: number) => void): Promise<{ status: number; body: { key?: string; images?: string[]; error?: string } }> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open("POST", endpoint);
    x.setRequestHeader("Content-Type", "application/json");
    x.upload.onprogress = (e) => e.lengthComputable && onPct(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    x.onload = () => {
      let body = {};
      try { body = JSON.parse(x.responseText); } catch { /* non-JSON error page */ }
      resolve({ status: x.status, body });
    };
    x.onerror = () => resolve({ status: 0, body: { error: "The upload didn't reach us. Check your connection and try again." } });
    x.send(JSON.stringify({ dataUrl }));
  });
}

export default function Shots({
  endpoint,
  images,
  onImages,
  onGone,
  onBusy,
  invalid = false,
  locked = false,
  tile = "16 / 10",
}: {
  endpoint: string;
  images: string[];
  onImages: (images: string[]) => void;
  /** The link stopped being open (410/404). */
  onGone: () => void;
  /** How many uploads are still running, for "Waiting for 1 upload to finish". */
  onBusy?: (n: number) => void;
  invalid?: boolean;
  /** Read-only (submitted, signed off). */
  locked?: boolean;
  tile?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [pending, setPending] = useState<Pending[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const seq = useRef(0);

  useEffect(() => onBusy?.(pending.length), [pending.length, onBusy]);

  const room = SHOT_CAP - images.length - pending.length;

  async function add(list: FileList | null) {
    setError(null);
    const files = Array.from(list ?? []).filter((f) => ACCEPT.includes(f.type));
    if (!files.length) return setError("Choose a PNG, JPEG, WebP or AVIF image.");
    if (files.length > room) setError(room <= 0 ? `You already have ${SHOT_CAP}. Delete one to add another.` : `Only ${room} more can be added. The first ${room} are uploading.`);
    const take = files.slice(0, Math.max(0, room)).map((f) => ({ id: ++seq.current, name: f.name, pct: 0, file: f }));
    if (!take.length) return;
    setPending((p) => [...p, ...take.map(({ file: _f, ...rest }) => rest)]);
    for (const t of take) {
      const set = (pct: number) => setPending((p) => p.map((x) => (x.id === t.id ? { ...x, pct } : x)));
      try {
        const dataUrl = await toDataUrl(t.file);
        const r = await post(endpoint, dataUrl, set);
        if (r.status === 410 || r.status === 404) { onGone(); break; }
        if (r.status < 200 || r.status >= 300) throw new Error(r.body.error || `Upload failed (${r.status}).`);
        if (r.body.images) onImages(r.body.images);
      } catch (e) {
        setError(`${t.name}: ${e instanceof Error ? e.message : "Upload failed."}`);
      } finally {
        setPending((p) => p.filter((x) => x.id !== t.id));
      }
    }
    // After a 410 the rest never ran: drop their tiles too.
    setPending((p) => p.filter((x) => !take.some((t) => t.id === x.id)));
  }

  async function remove(key: string) {
    setDeleting(key);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
      if (res.status === 410) return onGone();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't delete that screenshot.");
      if (data.images) onImages(data.images);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete that screenshot.");
    } finally {
      setDeleting(null);
    }
  }

  const box = { aspectRatio: tile, borderRadius: 6, overflow: "hidden" } as const;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="pm-shots">
        {images.map((k, i) => (
          <div key={k} style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
            <div style={{ ...box, background: "var(--line-soft)" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={keyToUrl(k)} alt={`Screenshot ${i + 1}${i === 0 ? ", the cover" : ""}`} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
            </div>
            <span style={{ fontSize: 13 }}>
              {i + 1}
              {i === 0 ? " · cover" : ""}
              {!locked && (
                <button type="button" className="pm-tlink" style={{ fontSize: 13, marginLeft: 6 }} disabled={deleting === k} onClick={() => remove(k)} aria-label={`Delete screenshot ${i + 1}`}>
                  {deleting === k ? "Deleting…" : "Delete"}
                </button>
              )}
            </span>
          </div>
        ))}
        {pending.map((p) => (
          <div key={p.id} style={{ ...box, border: "1px solid var(--line)", background: "#fff", display: "flex", flexDirection: "column", justifyContent: "center", gap: 8, padding: 12, boxSizing: "border-box" }}>
            <span style={{ fontSize: 13, overflowWrap: "anywhere" }}>{p.name} · {p.pct}%</span>
            <div role="progressbar" aria-label={`Uploading ${p.name}`} aria-valuenow={p.pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 6, background: "var(--line-soft)", borderRadius: 3 }}>
              <div style={{ width: `${p.pct}%`, height: 6, background: "var(--teal)", borderRadius: 3 }} />
            </div>
          </div>
        ))}
        {!locked && room > 0 && (
          <>
            <input
              ref={input}
              id={inputId}
              type="file"
              accept={ACCEPT.join(",")}
              multiple
              hidden
              onChange={(e) => { add(e.target.files); e.target.value = ""; }}
            />
            <button
              type="button"
              onClick={() => input.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
              style={{
                ...box, minHeight: 72, border: `1px dashed ${invalid ? "var(--red-ink)" : "var(--ink-4)"}`,
                background: over ? "var(--teal-tint)" : "#fff", color: "var(--teal-deep)", font: "500 14px var(--body)", cursor: "pointer",
              }}
            >
              {images.length + pending.length === 0 ? "Choose images, or drop them here" : room === 1 ? "Add 1 more" : `Add up to ${room} more`}
            </button>
          </>
        )}
      </div>
      {error && <p role="alert" style={{ margin: 0, color: "var(--red-ink)", fontSize: 13 }}>{error}</p>}
    </div>
  );
}
