"use client";
// A screenshot request (a kind='screenshots' link, no sign-in): up to 4 pictures,
// the first is the cover, then "Send for review". Pictures save as soon as they
// upload; the server's list is the truth. Sent links can be pulled back to add more
// until someone reviews them.
import { useCallback, useState } from "react";
import { ResultCard, Tag } from "@/components/ui";
import { Notice, PmHeader, PmStyles, SignedIn, eyebrow } from "../../wrap-up/PmChrome";
import Shots, { SHOT_CAP } from "./Shots";

const fmtTime = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export default function UploadClient({
  token,
  projectTitle,
  hasImages,
  initialImages,
  reviewNote,
  initialSubmitted = false,
  replyTo,
  me,
}: {
  token: string;
  projectTitle: string;
  /** The project already has screenshots in the gallery. */
  hasImages: boolean;
  initialImages: string[];
  reviewNote: string | null;
  initialSubmitted?: boolean;
  replyTo: string; // passed in: lib/email imports Resend, keep it out of the client bundle
  me?: string | null;
}) {
  const endpoint = `/api/contribute/${token}`;
  const [images, setImages] = useState<string[]>(initialImages);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [uploads, setUploads] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(initialSubmitted);
  const [reopening, setReopening] = useState(false);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onImages = useCallback((next: string[]) => {
    setImages(next);
    setSavedAt(new Date());
  }, []);

  const submit = useCallback(async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}/submit`, { method: "POST" });
      if (res.status === 410) return setGone(true);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Not sent. Try again.");
      setSubmitted(true);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Not sent. Try again.");
    } finally {
      setSubmitting(false);
    }
  }, [endpoint]);

  const pullBack = useCallback(async () => {
    setReopening(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}/reopen`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't pull it back.");
      const now = await fetch(endpoint).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (now?.images) setImages(now.images);
      setSubmitted(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't pull it back.");
    } finally {
      setReopening(false);
    }
  }, [endpoint]);

  const header = <PmHeader right={me ? <SignedIn name={me} /> : undefined} />;
  const questions = (
    <p style={{ margin: 0, color: "var(--ink-3)" }}>
      Questions? Email <a className="link" href={`mailto:${replyTo}`}>{replyTo}</a>.
    </p>
  );

  if (gone) {
    return (
      <div className="atlas">
        <PmStyles />
        {header}
        <main className="pm-main tight" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <Notice
            kind="Link closed"
            title="This link is no longer open."
            body="It may have expired, or a teammate already sent the screenshots. Ask your BU Spark! contact for a new screenshot link."
          />
          {questions}
        </main>
      </div>
    );
  }

  return (
    <div className="atlas">
      <PmStyles />
      {header}
      <main className="pm-main tight" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div>
          <div style={eyebrow}>Screenshot request</div>
          <h1 className="pm-h1 detail" style={{ margin: "8px 0 6px" }}>Screenshots for {projectTitle}</h1>
          <p style={{ margin: 0, fontSize: 16, color: "var(--ink-2)" }}>
            {hasImages ? "" : "The BU Spark! project gallery has no pictures of this project. "}
            Add up to {SHOT_CAP}. The first one is the cover.
          </p>
        </div>

        {submitted ? (
          <>
            <ResultCard title={<span style={{ font: "600 22px var(--display)" }}>Thanks, sent for review.</span>}>
              <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                <span>BU Spark! staff will look at them. You&rsquo;ll hear back if they need a different picture. Forgot one?</span>
                <button type="button" className="btn btn-secondary" onClick={pullBack} disabled={reopening}>
                  {reopening ? "Pulling back…" : "Pull back to edit"}
                </button>
              </div>
            </ResultCard>
            <Shots endpoint={endpoint} images={images} onImages={onImages} onGone={() => setGone(true)} locked />
          </>
        ) : (
          <>
            {reviewNote && (
              <div role="status" style={{ padding: "16px 20px", background: "var(--amber-fill)", borderRadius: 8 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                  <Tag kind="sent_back" />
                  <strong style={{ fontWeight: 600 }}>Note from BU Spark! staff</strong>
                </div>
                <p style={{ margin: 0, fontSize: 16, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>&ldquo;{reviewNote}&rdquo;</p>
              </div>
            )}
            <p style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>
              PNG, JPEG or WebP. At least 1600px wide looks best (we resize to 2000px); smaller looks soft. Full-window
              screenshots work best. No personal data, logins or client-confidential numbers. Anyone with this link can
              add to it, so you can share it with a teammate.
            </p>
            <Shots endpoint={endpoint} images={images} onImages={onImages} onGone={() => setGone(true)} onBusy={setUploads} />
            <div className="pm-foot">
              <button type="button" className="btn btn-primary" style={{ height: 44 }} onClick={submit} disabled={submitting || uploads > 0 || images.length < 1}>
                {submitting ? "Sending…" : "Send for review"}
              </button>
              <span role="status" style={{ color: "var(--ink-2)", fontSize: 13 }}>
                {uploads > 0
                  ? `Waiting for ${uploads} upload${uploads === 1 ? "" : "s"} to finish`
                  : images.length < 1
                    ? "Add at least one screenshot first."
                    : `✓ Saved${savedAt ? ` ${fmtTime(savedAt)}` : ""} · ${images.length} of ${SHOT_CAP}`}
              </span>
            </div>
          </>
        )}
        {error && <p role="alert" style={{ margin: 0, color: "var(--red-ink)" }}>{error}</p>}
        {questions}
      </main>
    </div>
  );
}
