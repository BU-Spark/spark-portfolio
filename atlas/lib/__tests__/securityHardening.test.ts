import { describe, it, expect, vi, beforeEach } from "vitest";
import { safeCallback } from "@/lib/callback";
import { httpUrl } from "@/lib/runs";

const s3Mocks = vi.hoisted(() => ({
  putObject: vi.fn(),
  getObject: vi.fn(),
  S3ConfigError: class S3ConfigError extends Error {},
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/s3", () => s3Mocks);

import {
  checkUploadContentLength,
  detectImageMime,
  MAX_UPLOAD_CONTENT_LENGTH,
  parseImageObjectKey,
  processImageUpload,
} from "@/lib/upload";
import { GET as getImageRoute } from "@/app/api/img/[...key]/route";

const ORIGIN = "https://atlas.buspark.io";
const VALID_UUID = "123e4567-e89b-12d3-a456-426614174000";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const AVIF_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
]);
const AVIF_MIF1_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
  0x6d, 0x69, 0x66, 0x31, 0x00, 0x00, 0x00, 0x00,
  0x6d, 0x69, 0x66, 0x31, 0x61, 0x76, 0x69, 0x66,
]);

function toDataUrl(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}

describe("safeCallback open-redirect hardening", () => {
  it("rejects backslash-normalized and protocol-relative paths", () => {
    expect(safeCallback("/\\evil.com", ORIGIN)).toBe("/");
    expect(safeCallback(" /\\evil.com", ORIGIN, "/after-login")).toBe("/after-login");
    expect(safeCallback("\\evil.com", ORIGIN)).toBe("/");
    expect(safeCallback("//evil.com/admin", ORIGIN)).toBe("/");
    expect(safeCallback("/\t/evil.com", ORIGIN)).toBe("/");
  });

  it("allows same-origin relative and absolute URLs", () => {
    expect(safeCallback("/admin/projects?tab=all", ORIGIN)).toBe("/admin/projects?tab=all");
    expect(safeCallback(`${ORIGIN}/admin/closeout/abc`, ORIGIN)).toBe("/admin/closeout/abc");
  });

  it("rejects cross-origin and javascript: URLs", () => {
    expect(safeCallback("https://evil.com/admin", ORIGIN)).toBe("/");
    expect(safeCallback("javascript:alert(1)", ORIGIN)).toBe("/");
  });
});

describe("JSON-LD XSS escaping", () => {
  it("escapes < so </script> and <!-- cannot break out of script tags", () => {
    const payload = {
      "@context": "https://schema.org",
      name: '</script><script>alert("xss")</script><!--',
    };
    const escaped = JSON.stringify(payload).replace(/</g, "\\u003c");
    expect(escaped).not.toContain("<");
    expect(escaped).not.toContain("</script>");
    expect(JSON.parse(escaped)).toEqual(payload);
  });
});

describe("image key validation and proxy headers", () => {
  beforeEach(() => {
    s3Mocks.putObject.mockReset();
    s3Mocks.getObject.mockReset();
  });

  it("accepts only projects/<uuid>.<ext> keys and blocks traversal", () => {
    expect(parseImageObjectKey(["projects", `${VALID_UUID}.webp`])).toBe(
      `projects/${VALID_UUID}.webp`
    );
    expect(parseImageObjectKey(["projects", `${VALID_UUID}.png`])).toBe(
      `projects/${VALID_UUID}.png`
    );
    expect(parseImageObjectKey(["projects", `${VALID_UUID}.jpeg`])).toBe(
      `projects/${VALID_UUID}.jpeg`
    );
    expect(parseImageObjectKey(["projects", `${VALID_UUID}.avif`])).toBe(
      `projects/${VALID_UUID}.avif`
    );

    // Path traversal & malformed encodings
    expect(parseImageObjectKey(["projects", "..", "secret.png"])).toBeNull();
    expect(parseImageObjectKey(["projects", `%2e%2e%2f${VALID_UUID}.png`])).toBeNull();
    expect(parseImageObjectKey(["projects", `${VALID_UUID}.png%00.jpg`])).toBeNull();
    expect(parseImageObjectKey(["projects", "%E0%A4%A"])).toBeNull();
    expect(parseImageObjectKey(["other", `${VALID_UUID}.png`])).toBeNull();
    expect(parseImageObjectKey(["projects", "not-a-uuid.png"])).toBeNull();
    expect(parseImageObjectKey(["projects", `${VALID_UUID}.svg`])).toBeNull();
  });

  it("serves valid images with nosniff and sandbox CSP, and 404s traversal", async () => {
    const badRes = await getImageRoute(new Request(`${ORIGIN}/api/img/projects/%2e%2e/secret`), {
      params: Promise.resolve({ key: ["projects", "%2e%2e", "secret"] }),
    });
    expect(badRes.status).toBe(404);
    expect(s3Mocks.getObject).not.toHaveBeenCalled();

    s3Mocks.getObject.mockResolvedValueOnce({
      body: new ReadableStream(),
      contentType: "image/webp",
    });
    const okRes = await getImageRoute(
      new Request(`${ORIGIN}/api/img/projects/${VALID_UUID}.webp`),
      { params: Promise.resolve({ key: ["projects", `${VALID_UUID}.webp`] }) }
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(okRes.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
  });
});

describe("image upload magic-byte & size hardening", () => {
  beforeEach(() => {
    s3Mocks.putObject.mockReset();
  });

  it("detects PNG, JPEG, WEBP, and AVIF magic bytes", () => {
    expect(detectImageMime(PNG_BYTES)).toBe("image/png");
    expect(detectImageMime(JPEG_BYTES)).toBe("image/jpeg");
    expect(detectImageMime(WEBP_BYTES)).toBe("image/webp");
    expect(detectImageMime(AVIF_BYTES)).toBe("image/avif");
    expect(detectImageMime(AVIF_MIF1_BYTES)).toBe("image/avif");
    expect(detectImageMime(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  });

  it("rejects mismatched magic bytes and disguised HTML/SVG payloads", async () => {
    const htmlAsPng = toDataUrl("image/png", new TextEncoder().encode("<script>alert(1)</script>"));
    const res1 = await processImageUpload(htmlAsPng);
    expect(res1).toEqual({ ok: false, status: 400, error: "Unsupported or mismatched image content" });

    const jpegAsPng = toDataUrl("image/png", JPEG_BYTES);
    const res2 = await processImageUpload(jpegAsPng);
    expect(res2).toEqual({ ok: false, status: 400, error: "Unsupported or mismatched image content" });
    expect(s3Mocks.putObject).not.toHaveBeenCalled();
  });

  it("accepts valid magic bytes matching declared mime type", async () => {
    s3Mocks.putObject.mockResolvedValueOnce(undefined);
    const res = await processImageUpload(toDataUrl("image/webp", WEBP_BYTES));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.key).toMatch(/^projects\/[0-9a-f-]+\.webp$/);
    expect(s3Mocks.putObject).toHaveBeenCalledTimes(1);
  });

  it("rejects Content-Length > 9MB before body parsing", async () => {
    expect(checkUploadContentLength(String(MAX_UPLOAD_CONTENT_LENGTH + 1))).toEqual({
      ok: false,
      status: 413,
      error: "Image too large",
    });
    expect(checkUploadContentLength(String(MAX_UPLOAD_CONTENT_LENGTH))).toBeNull();

    const res = await processImageUpload(
      toDataUrl("image/png", PNG_BYTES),
      String(MAX_UPLOAD_CONTENT_LENGTH + 1)
    );
    expect(res).toEqual({ ok: false, status: 413, error: "Image too large" });
    expect(s3Mocks.putObject).not.toHaveBeenCalled();
  });
});

describe("safe URL checks for scoping/external links", () => {
  it("allows http(s) URLs and rejects javascript:, data:, vbscript:, and empty values", () => {
    expect(httpUrl("https://docs.google.com/document/d/123")).toBe(
      "https://docs.google.com/document/d/123"
    );
    expect(httpUrl("http://example.com/path")).toBe("http://example.com/path");
    expect(httpUrl("javascript:alert(1)")).toBeNull();
    expect(httpUrl(" javascript:alert(1)")).toBeNull();
    expect(httpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(httpUrl("vbscript:msgbox(1)")).toBeNull();
    expect(httpUrl("")).toBeNull();
    expect(httpUrl(null)).toBeNull();
  });
});
