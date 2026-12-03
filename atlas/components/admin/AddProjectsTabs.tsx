"use client";
// Shared tab bar for the four ways to add projects. Each page renders its own
// "Add projects" heading and subtitle; this is just the switcher.
import { useEffect, useState } from "react";
import Link from "next/link";

const TABS = [
  { href: "/admin/import/pd", label: "From PDs" },
  { href: "/admin/import", label: "From tracker CSV" },
  { href: "/admin/new", label: "By hand" },
  { href: "/admin/inbox", label: "Needs matching" },
];

export default function AddProjectsTabs({ current }: { current: string }) {
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    fetch("/api/inbox")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => typeof d?.count === "number" && setOpen(d.count))
      .catch(() => {}); // count is decoration; the tab works without it
  }, []);
  return (
    <nav className="tabs" aria-label="Add projects" style={{ margin: "0 0 18px" }}>
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={`tab${t.href === current ? " on" : ""}`}
          aria-current={t.href === current ? "page" : undefined}
        >
          {t.label}
          {t.href === "/admin/inbox" && open ? <span className="c"> {open}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
