import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The app's "@/..." imports, so route handlers can be tested too.
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    environment: "node",
    // Don't scan node_modules, the Next build, or temporary agent worktrees
    // (.claude/worktrees holds repo checkouts whose *.test.ts would double-run).
    exclude: ["node_modules/**", ".next/**", ".claude/**", "dist/**"],
  },
});
