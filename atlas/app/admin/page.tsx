"use client";
// Home, /admin: the only queue (design: home.html, home-empty.html). Three sections:
// Needs you, Needs your team, Waiting on someone else; rows read "{Verb} {object}
// from {who}", oldest first, and open the item. Waiting rows carry the wrap-up state
// and Remind / Resend, whose results stay under the row. "Not now" on Decide who
// sees offers Undo; "Skipped (n)" at the bottom lists those rows with Put back.
// Data: /api/approvals (lib/queries/home.ts); row targets: lib/approval-links.ts.
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useActor, orgLabel } from "@/components/admin/ActorContext";
import { SectionHeading, Tag, ResultCard, Skeleton, LoadState, PartialLoad } from "@/components/ui";
import { ageLabel } from "@/lib/labels";
import { currentTerm } from "@/lib/semester";
import { HOME_HREF } from "@/lib/approval-links";
import { shortName, whenAgain, type HomeData, type HomeRow, type WaitingRow } from "@/lib/home";

type Result =
  | { kind: "reminded"; at: string; to: string; who: string }
  | { kind: "resent"; to: string; who: string; at: string }
  | { kind: "link"; url: string; why?: string }
  | { kind: "restored" }
  | { kind: "error"; text: string };

const mono: CSSProperties = { font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)" };
const ageStyle: CSSProperties = { font: "500 12px var(--mono)", letterSpacing: ".06em", textTransform: "uppercase", color: "var(--ink-2)", textAlign: "right" };
const rowLine: CSSProperties = { borderBottom: "1px solid var(--line)" };
// Right-hand meta (tag, action, age): one line beside the title, which wraps alone
// (the one-pager Candidates layout). It only wraps when the row is phone-narrow.
const meta: CSSProperties = { display: "flex", gap: 12, alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap" };
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, status: r.status, d: await r.json().catch(() => ({})) };
}

/** Verb + title; the note sits under it as its own line. The tag goes in the meta column. */
function Sentence({ row }: { row: Pick<HomeRow, "verb" | "text" | "note"> }) {
  return (
    <>
      <strong style={{ fontWeight: 600 }}>{row.verb}</strong>
      {row.text}
      {row.note && <span style={{ display: "block", marginTop: 2, fontSize: 14, color: "var(--ink-3)" }}>{row.note}</span>}
    </>
  );
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ padding: "20px 4px 36px" }}>
      <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 500 }}>{title}</p>
      <p style={{ margin: 0, color: "var(--ink-2)" }}>{children}</p>
    </div>
  );
}

export default function HomePage() {
  const actor = useActor();
  const [data, setData] = useState<HomeData | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [today, setToday] = useState("");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [dismissed, setDismissed] = useState<HomeRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setStatus("loading");
    try {
      const r = await fetch("/api/approvals");
      if (!r.ok) throw new Error(String(r.status));
      setData(await r.json());
      setStatus("ready");
    } catch {
      if (!quiet) setStatus("error");
    }
  }, []);

  useEffect(() => {
    // Client-only, so the server's clock and time zone never reach the markup.
    setToday(`${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })} · ${currentTerm()}`);
    load();
  }, [load]);

  const setResult = (key: string, r: Result) => setResults((m) => ({ ...m, [key]: r }));
  // Resend mints a new token for an expired link, so results follow the project.
  const resultKey = (w: WaitingRow) => (w.projectId ? `p:${w.projectId}` : w.key);

  async function remind(w: WaitingRow) {
    setBusy(w.key);
    try {
      const { ok, status: code, d } = await post("/api/closeout/remind", { token: w.token });
      if (ok && d.emailed) {
        setResult(resultKey(w), { kind: "reminded", at: d.at, to: d.to, who: w.who });
        // Once per 24 hours per PM: every row of this PM turns to "Reminded".
        setData((cur) => cur && {
          ...cur,
          waiting: cur.waiting.map((x) => (x.to && w.to && x.to.toLowerCase() === w.to.toLowerCase() ? { ...x, remindAfter: d.remindAfter } : x)),
        });
      } else if (d.url) {
        setResult(resultKey(w), { kind: "link", url: d.url, why: d.error ?? "Email is not set up here." });
      } else {
        if (code === 429 && d.remindAfter) {
          setData((cur) => cur && { ...cur, waiting: cur.waiting.map((x) => (x.key === w.key ? { ...x, remindAfter: d.remindAfter } : x)) });
        }
        setResult(resultKey(w), { kind: "error", text: `Not sent: ${d.error ?? "something went wrong"}` });
      }
    } catch {
      setResult(resultKey(w), { kind: "error", text: "Not sent: the connection dropped. Try again." });
    }
    setBusy(null);
  }

  async function resend(w: WaitingRow) {
    setBusy(w.key);
    try {
      const { ok, d } = await post("/api/closeout", { term: w.term, projectIds: [w.projectId] });
      const r = d.results?.[0];
      if (ok && r?.sent) setResult(resultKey(w), { kind: "resent", to: r.to, who: w.who, at: new Date().toISOString() });
      else if (r?.url) setResult(resultKey(w), { kind: "link", url: r.url, why: r.reason });
      else setResult(resultKey(w), { kind: "error", text: `Not sent: ${r?.reason ?? d.error ?? "something went wrong"}` });
      // The new link replaces the expired one: reload so the row shows it.
      await load(true);
    } catch {
      setResult(resultKey(w), { kind: "error", text: "Not sent: the connection dropped. Try again." });
    }
    setBusy(null);
  }

  async function notNow(row: HomeRow) {
    if (!row.projectId) return;
    setBusy(row.key);
    try {
      const { ok, d } = await post("/api/approvals", { action: "dismiss-publish", projectId: row.projectId });
      if (ok) {
        const projectId = row.projectId;
        setDismissed((l) => [...l, row]);
        // No reload: the "Not now" note sits where the row was, and needs the row in data.
        setData((cur) => cur && {
          ...cur,
          skipped: [
            { projectId, title: row.title ?? "this project", skippedAt: new Date().toISOString(), href: row.href },
            ...cur.skipped.filter((x) => x.projectId !== projectId),
          ],
        });
        window.dispatchEvent(new Event("atlas:queue-changed"));
      } else setResult(row.key, { kind: "error", text: `Not changed: ${d.error ?? "something went wrong"}` });
    } catch {
      setResult(row.key, { kind: "error", text: "Not changed: the connection dropped. Try again." });
    }
    setBusy(null);
  }

  // Undo (on the Not now note) and Put back (Skipped list): clear the stamp, then
  // reload so the row returns to its section. Results use the row's key, so the
  // "Back on Home" card shows under the returned row.
  async function restore(projectId: string) {
    const key = `decide:${projectId}`;
    setBusy(key);
    try {
      const { ok, d } = await post("/api/approvals", { action: "restore-publish", projectId });
      if (ok) {
        setDismissed((l) => l.filter((r) => r.projectId !== projectId));
        setResult(key, { kind: "restored" });
        window.dispatchEvent(new Event("atlas:queue-changed"));
        await load(true);
      } else setResult(key, { kind: "error", text: `Not put back: ${d.error ?? "something went wrong"}` });
    } catch {
      setResult(key, { kind: "error", text: "Not put back: the connection dropped. Try again." });
    }
    setBusy(null);
  }

  const eyebrow = <div style={mono}>{today || " "}</div>;

  if (status !== "ready" || !data) {
    return (
      <div className="content">
        <div style={{ maxWidth: 896 }}>
          {eyebrow}
          <h1 style={titleStyle}>Needs you</h1>
          <div style={{ marginTop: 36 }}>
            {status === "error" ? (
              <LoadState status="error" what="Home" onRetry={() => load()} errorText="Nothing was changed. Check your connection and press Retry." />
            ) : (
              <Skeleton lines={4} label="Loading Home…" />
            )}
          </div>
        </div>
      </div>
    );
  }

  const gone = new Set(dismissed.map((r) => r.key));
  const needsYou = data.needsYou.filter((r) => !gone.has(r.key));
  const needsTeam = data.needsTeam.filter((r) => !gone.has(r.key));
  const waiting = data.waiting;
  const n = needsYou.length + needsTeam.length;
  const missing = data.missingInfo ?? 0;
  const missingText = `${missing} ${plural(missing, "project is", "projects are")} missing info`;
  const me = shortName(actor?.name);
  const partial = data.failed.length > 0 && <PartialLoad what="this list" onRetry={() => load()} />;
  const notes = (from: HomeRow[]) =>
    dismissed.filter((d) => from.some((r) => r.key === d.key)).map((d) => {
      const r = results[d.key];
      return (
        <div key={d.key} style={{ padding: "12px 4px", ...rowLine }}>
          <ResultCard title={`Not now: ${d.title ?? "this project"} leaves Home until its next wrap-up is signed off.`}>
            Its visibility did not change. Nobody was emailed. It is under Skipped at the bottom of Home.{" "}
            <button type="button" className="btn btn-secondary" style={{ marginTop: 8 }} disabled={busy === d.key}
              onClick={() => d.projectId && restore(d.projectId)} aria-label={`Undo Not now: ${d.title ?? "this project"}`}>
              {busy === d.key ? "Undoing…" : "Undo"}
            </button>
          </ResultCard>
          {r?.kind === "error" && <p role="alert" style={{ margin: "8px 0 0", color: "var(--red-ink)", fontSize: 13 }}>✕ {r.text}</p>}
        </div>
      );
    });
  const youNotes = notes(data.needsYou);
  const teamNotes = notes(data.needsTeam);

  const skipped = data.skipped;
  const skippedBlock = skipped.length > 0 && (
    <div style={{ marginTop: 20, paddingTop: 20, borderTop: "1px solid var(--line)" }}>
      <button type="button" className="link" aria-expanded={showSkipped} onClick={() => setShowSkipped((v) => !v)}
        style={{ background: "none", border: 0, padding: 0, font: "inherit", fontSize: 16, cursor: "pointer" }}>
        Skipped ({skipped.length}) {showSkipped ? "▴" : "▾"}
      </button>
      {showSkipped && (
        <>
          <p style={{ margin: "6px 0 4px", fontSize: 13, color: "var(--ink-3)" }}>
            Decide who sees, answered &ldquo;Not now&rdquo;. Put back returns it to Home. Visibility does not change and nobody is emailed.
          </p>
          {skipped.map((x) => {
            const key = `decide:${x.projectId}`;
            const r = results[key];
            return (
              <div key={x.projectId} style={{ padding: "10px 4px", ...rowLine }}>
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) fit-content(50%)", alignItems: "center", gap: 16 }}>
                  <Link href={x.href} className="row-hover" style={{ fontSize: 16, color: "var(--ink)", textDecoration: "none", overflowWrap: "break-word" }}>
                    {x.title}
                  </Link>
                  <span style={meta}>
                    <button type="button" className="btn btn-secondary" disabled={busy === key} onClick={() => restore(x.projectId)}
                      aria-label={`Put back: ${x.title}`}>
                      {busy === key ? "Putting back…" : "Put back"}
                    </button>
                    <span style={ageStyle}>{ageLabel(x.skippedAt)}</span>
                  </span>
                </div>
                {r?.kind === "error" && <p role="alert" style={{ margin: "8px 0 0", color: "var(--red-ink)", fontSize: 13 }}>✕ {r.text}</p>}
              </div>
            );
          })}
        </>
      )}
    </div>
  );

  if (n === 0 && waiting.length === 0 && dismissed.length === 0 && !data.failed.length) {
    return (
      <div className="content">
        <div style={{ maxWidth: 896 }}>
          {eyebrow}
          <h1 style={titleStyle}>All clear</h1>
          <p style={{ margin: "6px 0 16px", color: "var(--ink-2)", fontSize: 16 }}>
            Nothing needs you or your team, and you are not waiting on anyone.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link href="/admin/closeout" className="btn btn-secondary">Open the Wrap-ups board</Link>
            {missing > 0 && <Link href={HOME_HREF.missingInfo} className="btn btn-secondary">{missingText}</Link>}
          </div>
          {skippedBlock}
        </div>
      </div>
    );
  }

  const homeRow = (row: HomeRow) => {
    const r = results[row.key];
    if (row.kind !== "decide") {
      return (
        <Link key={row.key} href={row.href} className="row-hover" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) fit-content(50%) 16px", alignItems: "center", gap: 16, padding: "16px 4px", ...rowLine, textDecoration: "none", color: "var(--ink)", fontSize: 16 }}>
          <span style={{ minWidth: 0, overflowWrap: "break-word" }}><Sentence row={row} /></span>
          <span style={meta}>
            {row.tag && <Tag tone="neutral">{row.tag}</Tag>}
            <span style={ageStyle}>{ageLabel(row.since)}</span>
          </span>
          <span style={{ color: "var(--teal-deep)" }} aria-hidden="true">→</span>
        </Link>
      );
    }
    // "Decide who sees" also offers Not now, so the link is the sentence, not the row.
    return (
      <div key={row.key} style={{ padding: "10px 4px", ...rowLine }}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) fit-content(50%) 16px", alignItems: "center", gap: 16 }}>
          <Link href={row.href} className="row-hover" style={{ fontSize: 16, color: "var(--ink)", textDecoration: "none", padding: "6px 0", overflowWrap: "break-word" }}>
            <Sentence row={row} />
          </Link>
          <span style={meta}>
            {row.tag && <Tag tone="neutral">{row.tag}</Tag>}
            <button type="button" className="btn btn-secondary" disabled={busy === row.key} onClick={() => notNow(row)}
              aria-label={`Not now: ${row.title ?? "this project"}`}>
              {busy === row.key ? "Saving…" : "Not now"}
            </button>
            <span style={ageStyle}>{ageLabel(row.since)}</span>
          </span>
          <span style={{ color: "var(--teal-deep)" }} aria-hidden="true">→</span>
        </div>
        {r?.kind === "error" && <p role="alert" style={{ margin: "8px 0 0", color: "var(--red-ink)", fontSize: 13 }}>✕ {r.text}</p>}
        {r?.kind === "restored" && (
          <div style={{ marginTop: 8 }}>
            <ResultCard title={`Put back: ${row.title ?? "this project"} is on Home again.`}>Its visibility did not change. Nobody was emailed.</ResultCard>
          </div>
        )}
      </div>
    );
  };

  const waitingRow = (w: WaitingRow) => {
    const r = results[resultKey(w)];
    const expired = w.state.tags.includes("link_expired");
    let action: ReactNode = <span />;
    let reason: ReactNode = null;
    if (w.withLead) {
      action = <span />;
    } else if (expired) {
      action = w.projectId && w.term ? (
        <button type="button" className="btn btn-secondary" disabled={busy === w.key} onClick={() => resend(w)}>
          {busy === w.key ? "Sending…" : "Resend"}
        </button>
      ) : (
        <Link href={HOME_HREF.waiting(w.term)} className="btn btn-secondary">Open</Link>
      );
    } else if (!w.to) {
      action = <button type="button" className="btn btn-secondary" disabled>Remind</button>;
      reason = "No email on file for this PM. Add it on the Wrap-ups board.";
    } else if (w.remindAfter) {
      action = <button type="button" className="btn btn-secondary" disabled>Reminded</button>;
      if (!r) reason = `${w.who} was reminded in the last 24 hours. You can remind again ${whenAgain(w.remindAfter)}.`;
    } else {
      action = (
        <button type="button" className="btn btn-secondary" disabled={busy === w.key} onClick={() => remind(w)}>
          {busy === w.key ? "Sending…" : "Remind"}
        </button>
      );
    }
    return (
      <div key={w.key} style={{ padding: "12px 4px", ...rowLine, display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) fit-content(50%)", alignItems: "center", gap: 16 }}>
          <Link href={HOME_HREF.waiting(w.term)} className="row-hover" style={{ fontSize: 16, color: "var(--ink)", textDecoration: "none", overflowWrap: "break-word" }}>
            <strong style={{ fontWeight: 600 }}>{w.verb}</strong>{w.text}
          </Link>
          {/* The verb already reads "With {PM} for N days", so only the tags (sent back,
              link expired) go here, not a state pill repeating it. */}
          <span style={meta}>
            {w.state.tags.map((t) => <Tag key={t} kind={t} />)}
            {action}
          </span>
        </div>
        {reason && <p style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>{reason}</p>}
        {r?.kind === "reminded" && (
          <div role="status" style={{ display: "grid", gridTemplateColumns: "24px minmax(0,1fr)", gap: 12, alignItems: "center", padding: "10px 12px", background: "var(--teal-tint)", borderRadius: 8, color: "var(--teal-ink)", fontSize: 13 }}>
            <span aria-hidden="true">✓</span>
            <span>Reminder sent today at {time(r.at)}. <strong style={{ fontWeight: 600 }}>{r.who} was emailed</strong> at {r.to}. You can remind again tomorrow.</span>
          </div>
        )}
        {r?.kind === "resent" && (
          <ResultCard title={`${r.who} was emailed.`}>A new link went to {r.to} today at {time(r.at)}.</ResultCard>
        )}
        {r?.kind === "link" && <ResultCard title="Nobody was emailed." link={r.url}>{r.why}</ResultCard>}
        {r?.kind === "error" && <p role="alert" style={{ margin: 0, color: "var(--red-ink)", fontSize: 13 }}>✕ {r.text}</p>}
      </div>
    );
  };

  return (
    <div className="content">
      <div style={{ maxWidth: 896 }}>
        {eyebrow}
        <h1 style={titleStyle}>Needs you</h1>
        <p style={{ margin: "6px 0 36px", color: "var(--ink-2)", fontSize: 16 }}>
          {n === 0
            ? "Nothing is waiting on you or your team."
            : `${n} ${plural(n, "thing is", "things are")} waiting on you or your team. Oldest first.`}
        </p>
        {partial}

        <SectionHeading count={needsYou.length} note={me ? `Addressed to you, ${me}` : "Addressed to you"}>Needs you</SectionHeading>
        {needsYou.length === 0 && !youNotes.length ? (
          <Empty title="Nothing is addressed to you.">
            A wrap-up lands here the moment a PM sends it to you. To see where each one is,{" "}
            <Link href="/admin/closeout" className="link">open the Wrap-ups board</Link>.
          </Empty>
        ) : (
          <div style={{ marginBottom: 40 }}>{needsYou.map(homeRow)}{youNotes}</div>
        )}

        <SectionHeading count={needsTeam.length} note={`Anyone on ${orgLabel(actor?.org)} can clear these`}>Needs your team</SectionHeading>
        {needsTeam.length === 0 && !teamNotes.length ? (
          <Empty title="Your team is clear.">
            Tracker rows that need matching, screenshots and suggested edits show up here. Starting a new semester?{" "}
            <Link href="/admin/import" className="link">Add projects</Link>.
          </Empty>
        ) : (
          <div style={{ marginBottom: 40 }}>{needsTeam.map(homeRow)}{teamNotes}</div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 16, paddingBottom: 10, borderBottom: "1px solid var(--ink-4)" }}>
          <h2 style={{ margin: 0, font: "600 18px var(--display)", color: "var(--ink-2)" }}>
            Waiting on someone else
            <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)", marginLeft: 6 }}>{waiting.length}</span>
          </h2>
          <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Not counted in your badge</span>
        </div>
        {waiting.length === 0 ? (
          <Empty title="You are not waiting on anyone.">
            Once wrap-ups go out, the ones still with a PM appear here with a Remind button.{" "}
            <Link href="/admin/closeout" className="link">Send wrap-ups</Link>.
          </Empty>
        ) : (
          <div style={{ marginBottom: 44 }}>{waiting.map(waitingRow)}</div>
        )}

        {missing > 0 && (
          <p style={{ margin: 0, paddingTop: 20, borderTop: "1px solid var(--line)", fontSize: 16 }}>
            <Link href={HOME_HREF.missingInfo} className="link">{missingText} →</Link>
          </p>
        )}
        {skippedBlock}
      </div>
    </div>
  );
}

const titleStyle: CSSProperties = {
  margin: "8px 0 0", font: "600 var(--fs-title)/1.05 var(--display)", letterSpacing: "-.02em", color: "var(--ink)",
};
