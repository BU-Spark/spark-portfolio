// "Other names" under a project title on the public page: a native <details>,
// collapsed by default. Renders nothing when there are none. Edited on the admin
// project page under Advanced → Other names.
export default function KnownAliases({ aliases }: { aliases?: string[] }) {
  if (!aliases?.length) return null;
  return (
    <details style={{ margin: "-8px 0 18px", fontSize: 14, color: "var(--ink-2)" }}>
      <summary
        style={{
          cursor: "pointer", font: "500 11px var(--mono)", letterSpacing: ".08em",
          textTransform: "uppercase", color: "var(--ink-3)",
        }}
      >
        Other names ({aliases.length})
      </summary>
      <ul style={{ margin: "8px 0 0", paddingLeft: 18, lineHeight: 1.6 }}>
        {aliases.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </details>
  );
}
