import { describe, it, expect, vi, afterEach } from "vitest";
import { authProviders, devLoginEnabled, DEV_LOGIN_ID } from "./auth-providers";

// Auth.js merges a provider's `options` over its defaults when it boots, so the
// effective id is options.id when one was given (Credentials defaults to "credentials").
const ids = (ps: ReturnType<typeof authProviders>) =>
  ps.map((p) => (p as { options?: { id?: string } }).options?.id ?? p.id);

afterEach(() => vi.unstubAllEnvs());

describe("dev sign-in", () => {
  it("is never offered when NODE_ENV is production, even with the flag set", () => {
    expect(devLoginEnabled("production", "1")).toBe(false);
    expect(ids(authProviders({ NODE_ENV: "production", ATLAS_DEV_LOGIN: "1" }))).toEqual(["google"]);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ATLAS_DEV_LOGIN", "1");
    expect(ids(authProviders())).not.toContain(DEV_LOGIN_ID);
  });

  it("needs ATLAS_DEV_LOGIN=1 outside production", () => {
    expect(ids(authProviders({ NODE_ENV: "development" }))).toEqual(["google"]);
    expect(ids(authProviders({ NODE_ENV: "development", ATLAS_DEV_LOGIN: "true" }))).toEqual(["google"]);
    expect(ids(authProviders({ NODE_ENV: "development", ATLAS_DEV_LOGIN: "1" }))).toEqual(["google", DEV_LOGIN_ID]);
  });
});
