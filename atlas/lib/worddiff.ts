// Word-level diff for the close-out sign-off view. Plain LCS over whitespace-split
// tokens (whitespace kept attached), so joining every part's text gives back the input.
export type DiffPart = { op: "same" | "add" | "del"; text: string };

// ponytail: O(n·m) LCS; returns null past ~4M cells (≈2000×2000 words) and the
// caller falls back to old → new. Swap in Myers diff if blurbs ever get that long.
export function wordDiff(a: string, b: string): DiffPart[] | null {
  const A = a.match(/\S+\s*|\s+/g) ?? [];
  const B = b.match(/\S+\s*|\s+/g) ?? [];
  const n = A.length, m = B.length;
  if (n * m > 4_000_000) return null;
  // Compare on the word alone so a changed trailing space/newline doesn't mark it changed.
  const key = (t: string) => t.trimEnd();
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i][j] = key(A[i]) === key(B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffPart[] = [];
  const push = (op: DiffPart["op"], text: string) => {
    const last = out[out.length - 1];
    if (last?.op === op) last.text += text;
    else out.push({ op, text });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (key(A[i]) === key(B[j])) { push("same", B[j]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push("del", A[i++]);
    else push("add", B[j++]);
  }
  while (i < n) push("del", A[i++]);
  while (j < m) push("add", B[j++]);
  return out;
}
