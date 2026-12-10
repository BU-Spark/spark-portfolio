"use client";
// Settings (design: team.html, lists.html, gallery-settings.html). Three tabs:
// Team, Lists, Public gallery. Every admin sees all three; only super admins can
// change Lists and Public gallery (PUT /api/settings is super-only). Both panels
// stay mounted, so switching tabs never drops unsaved edits.
import { Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import AdminsPanel from "@/components/admin/AdminsPanel";
import SettingsForm, { type SettingsTab } from "./SettingsForm";

type Tab = "team" | SettingsTab;
const TABS: { id: Tab; label: string }[] = [
  { id: "team", label: "Team" },
  { id: "lists", label: "Lists" },
  { id: "gallery", label: "Public gallery" },
];

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const router = useRouter();
  const pathname = usePathname();
  const param = useSearchParams().get("tab");
  // "admins" is the old name of the Team tab (/admin/users still links to it).
  const tab: Tab = param === "lists" || param === "gallery" ? param : "team";
  const pick = (t: Tab) => router.replace(`${pathname}?tab=${t}`, { scroll: false });

  return (
    <div className="content" style={{ maxWidth: 1120 }}>
      <h1 style={{ margin: "0 0 24px", font: "600 var(--fs-title)/1.05 var(--display)", letterSpacing: "-.02em" }}>Settings</h1>
      <div
        role="tablist" aria-label="Settings"
        style={{ display: "flex", gap: 28, borderBottom: "1px solid var(--line)", marginBottom: 20 }}
        onKeyDown={(e) => {
          const i = TABS.findIndex((t) => t.id === tab);
          const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!d) return;
          const next = TABS[(i + d + TABS.length) % TABS.length].id;
          pick(next);
          document.getElementById(`tab-${next}`)?.focus();
        }}
      >
        {TABS.map((t) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id} id={`tab-${t.id}`} role="tab" type="button" aria-selected={on} aria-controls={`panel-${t.id === "team" ? "team" : "settings"}`}
              tabIndex={on ? 0 : -1} onClick={() => pick(t.id)}
              style={{
                padding: "0 0 10px", border: 0, borderBottom: `2px solid ${on ? "var(--ink)" : "transparent"}`,
                background: "none", font: `${on ? 600 : 500} 15px var(--body)`, color: on ? "var(--ink)" : "var(--ink-2)",
                cursor: "pointer", marginBottom: -1,
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div id="panel-team" role="tabpanel" aria-labelledby="tab-team" hidden={tab !== "team"} style={{ maxWidth: 1120 }}>
        <AdminsPanel active={tab === "team"} />
      </div>
      <div id="panel-settings" role="tabpanel" aria-labelledby={`tab-${tab}`} hidden={tab === "team"}>
        <SettingsForm tab={tab === "team" ? "lists" : tab} />
      </div>
    </div>
  );
}
