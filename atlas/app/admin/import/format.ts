// Readable labels for the importer's change rows (ImportChange in lib/import.ts),
// shared by the CSV and PD import previews.
const FIELD_LABEL: Record<string, string> = {
  blurb: "Description", blurbTerm: "Description term", partner: "Partner", techNote: "Tech note",
  tech: "Tech tags", repoUrl: "Repository", driveUrl: "Drive folder", pdUrl: "PD link",
  pm: "PM", tpm: "TPM", eir: "EIR", seniorAdvisor: "Senior advisor", techAdvisor: "Tech advisor",
  sparkProgramLead: "Program lead", course: "Course", discipline: "Discipline",
};
export function prettyField(field: string): string {
  const m = field.match(/^runs\[(.+?)\](?:\.(\w+))?$/);
  if (m) return m[2] ? `${m[1]} · ${FIELD_LABEL[m[2]] ?? m[2]}` : `${m[1]} run`;
  return FIELD_LABEL[field] ?? field;
}
export function prettyValue(v: string): string {
  const t = (v || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  if (/^https?:\/\/docs\.google\.com\/document\//.test(t)) return "Google Doc";
  if (/^https?:\/\/drive\.google\.com\//.test(t)) return "Drive folder";
  if (/^https?:\/\/github\.com\//.test(t)) return t.replace(/^https?:\/\/github\.com\//, "github.com/");
  return t;
}
