import { PmHeader, PmPage } from "./PmChrome";

// Skeleton for "Your projects this semester" while the session and list load.
export default function Loading() {
  return (
    <PmPage header={<PmHeader home />}>
      <main className="pm-main" aria-busy="true" aria-label="Loading your projects">
        <div className="sk" style={{ height: 12, width: 220 }} />
        <div className="sk" style={{ height: 40, width: "70%", margin: "14px 0 36px" }} />
        <div style={{ borderTop: "2px solid var(--ink)" }}>
          {[0, 1, 2].map((i) => (
            <div key={i} style={{ padding: "22px 4px", borderBottom: "1px solid var(--line)" }}>
              <div className="sk" style={{ height: 20, width: "45%", marginBottom: 10 }} />
              <div className="sk" style={{ height: 14, width: "30%" }} />
            </div>
          ))}
        </div>
      </main>
    </PmPage>
  );
}
