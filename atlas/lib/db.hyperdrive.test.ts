// Which connection string local dev uses. Under `next dev` the platform proxy hands
// the app wrangler.jsonc's placeholder HYPERDRIVE, which used to win over
// DATABASE_URL and 500 every DB-backed page.
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f, revalidateTag: () => {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => { throw new Error("no cf"); } }));

const { hyperdriveApplies } = await import("./db");
const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;

describe("hyperdriveApplies", () => {
  it("uses Hyperdrive in production and preview", () => {
    expect(hyperdriveApplies(env({ NODE_ENV: "production", DATABASE_URL: "postgres://x" }))).toBe(true);
  });
  it("skips the placeholder binding under next dev", () => {
    expect(hyperdriveApplies(env({ NODE_ENV: "development", DATABASE_URL: "postgres://x" }))).toBe(false);
  });
  it("uses Hyperdrive in dev when its emulation is pointed at a real database", () => {
    expect(
      hyperdriveApplies(env({ NODE_ENV: "development", CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: "postgres://y" })),
    ).toBe(true);
  });
});
