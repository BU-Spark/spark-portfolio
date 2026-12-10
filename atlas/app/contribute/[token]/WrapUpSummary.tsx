// What the PM sent, read-only: shown after Submit (with Pull back) and once signed
// off. No hooks, so the server page and the client form both render it. Only the
// token holder sees this page, and they typed every value in it. Client contacts
// (admin-only) and everyone's emails are left out: a signed-off link stays readable.
import type { ReactNode } from "react";
import type { CloseoutDraft } from "@/lib/closeout";
import { keyToUrl } from "@/lib/imageClient";

const mono = { font: "13px var(--mono)", overflowWrap: "anywhere" } as const;

export default function WrapUpSummary({ draft, images, newProject }: { draft: CloseoutDraft; images: string[]; newProject: boolean }) {
  const team = draft.contributors.map((c) => `${c.firstName} ${c.lastName}`.trim()).filter(Boolean);
  const rows: [string, ReactNode][] = [
    [newProject ? "Client organisation" : "", draft.partner],
    ["Project brief (PD)", draft.pdUrl && <span style={mono}>{draft.pdUrl}</span>],
    ["Public summary", draft.blurb && <span style={{ whiteSpace: "pre-wrap" }}>{draft.blurb}</span>],
    [
      "Repository",
      draft.repoUrl && (
        <>
          <span style={mono}>{draft.repoUrl}</span>
          {draft.codePublic === "no" && <span style={{ color: "var(--ink-3)" }}> · code is private, available on request</span>}
        </>
      ),
    ],
    ["Live site or demo", draft.prodUrl && <span style={mono}>{draft.prodUrl}</span>],
    ["Final presentation", draft.presentationUrl && <span style={mono}>{draft.presentationUrl}</span>],
    ["Final report", draft.reportUrl && <span style={mono}>{draft.reportUrl}</span>],
    ["Tech", draft.tech.join(", ")],
    ["Topics", draft.topics.join(", ")],
    [
      "Screenshots",
      images.length > 0 && (
        <span style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
          {images.map((k, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={k} src={keyToUrl(k)} alt={`Screenshot ${i + 1}`} style={{ width: "100%", aspectRatio: "16 / 10", objectFit: "cover", borderRadius: 4, display: "block" }} />
          ))}
        </span>
      ),
    ],
    ["Team", team.length > 0 && <>{team.join(", ")} <span style={{ color: "var(--ink-3)" }}>· not shown in the gallery</span></>],
    ["Client website", draft.clientUrl && <span style={mono}>{draft.clientUrl}</span>],
    ["About the client", draft.clientDesc],
  ];
  return (
    <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(120px, 170px) minmax(0, 1fr)", gap: "12px 20px", paddingTop: 18, borderTop: "2px solid var(--ink)" }}>
      {rows
        .filter(([label, v]) => label && v)
        .map(([label, v]) => (
          <div key={label} style={{ display: "contents" }}>
            <dt style={{ color: "var(--ink-3)" }}>{label}</dt>
            <dd style={{ margin: 0, minWidth: 0 }}>{v}</dd>
          </div>
        ))}
    </dl>
  );
}
