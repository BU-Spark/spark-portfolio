// Shared image-upload core. Both the admin uploader (app/api/upload) and the
// token-gated PM uploader (app/api/contribute/[token]) accept the same WebP data
// URL produced by <ImageSlot>, validate it identically, store it in S3, and
// return the object key. Kept here so the two routes can't drift on type/size
// rules — the only thing that differs between them is the auth check.
import "server-only";
import { randomUUID } from "node:crypto";
import { putObject } from "@/lib/s3";

export const ALLOWED_IMAGE_TYPES = [
  "image/webp",
  "image/png",
  "image/jpeg",
  "image/avif",
] as const;
export type AllowedImageMime = (typeof ALLOWED_IMAGE_TYPES)[number];

const MAX_BYTES = 6 * 1024 * 1024; // ~6MB after the client-side downscale
export const MAX_UPLOAD_CONTENT_LENGTH = 9 * 1024 * 1024; // 9MB cap before JSON/body parsing

// Strict key shape produced by processImageUpload: `projects/<uuid>.<ext>`.
const IMAGE_KEY_RE =
  /^projects\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpe?g|avif)$/i;

export type UploadResult =
  | { ok: true; key: string }
  | { ok: false; status: number; error: string };

/**
 * Validate and normalize `/api/img/[...key]` segments into a safe S3 object key.
 * Rejects malformed percent-encoding, path traversal (`..`, `.`), slashes,
 * backslashes, null bytes, and any non-UUID key outside `projects/<uuid>.<ext>`.
 */
export function parseImageObjectKey(segments: string[]): string | null {
  if (!Array.isArray(segments) || segments.length !== 2) return null;
  const decoded: string[] = [];
  for (const seg of segments) {
    let part: string;
    try {
      part = decodeURIComponent(seg);
    } catch {
      return null;
    }
    if (
      !part ||
      part === "." ||
      part === ".." ||
      part.includes("/") ||
      part.includes("\\") ||
      part.includes("\0")
    ) {
      return null;
    }
    decoded.push(part);
  }
  const key = decoded.join("/");
  return IMAGE_KEY_RE.test(key) ? key : null;
}

/**
 * Reject oversized upload requests using `Content-Length` before parsing JSON/body.
 */
export function checkUploadContentLength(
  contentLengthHeader: string | number | null | undefined
): UploadResult | null {
  if (contentLengthHeader == null || contentLengthHeader === "") return null;
  const n = typeof contentLengthHeader === "number" ? contentLengthHeader : Number(contentLengthHeader);
  if (!Number.isFinite(n) || n < 0) {
    return { ok: false, status: 400, error: "Invalid Content-Length" };
  }
  if (n > MAX_UPLOAD_CONTENT_LENGTH) {
    return { ok: false, status: 413, error: "Image too large" };
  }
  return null;
}

/**
 * Inspect leading magic bytes to verify the decoded payload is actually one of
 * the allowed raster image formats (PNG, JPEG, WEBP, AVIF).
 */
export function detectImageMime(buf: Uint8Array): AllowedImageMime | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }

  // WEBP: "RIFF" <4 bytes> "WEBP"
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }

  // AVIF: ISO BMFF `ftyp` box with major brand `avif`/`avis`, or `mif1`/`miaf`
  // carrying `avif`/`avis` in compatible brands.
  if (
    buf.length >= 12 &&
    buf[4] === 0x66 && // f
    buf[5] === 0x74 && // t
    buf[6] === 0x79 && // y
    buf[7] === 0x70 // p
  ) {
    const ascii = (start: number) =>
      String.fromCharCode(buf[start], buf[start + 1], buf[start + 2], buf[start + 3]);
    const major = ascii(8);
    if (major === "avif" || major === "avis") return "image/avif";
    if (major === "mif1" || major === "miaf") {
      const boxSize =
        ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0;
      const limit = Math.min(buf.length, boxSize >= 16 ? boxSize : buf.length);
      for (let off = 16; off + 4 <= limit; off += 4) {
        const compat = ascii(off);
        if (compat === "avif" || compat === "avis") return "image/avif";
      }
    }
  }

  return null;
}

/**
 * Validate a base64 image data URL, store it in the bucket, and return its key.
 * Returns a discriminated result so callers can map failures to HTTP responses
 * without throwing.
 */
export async function processImageUpload(
  dataUrl: string | undefined,
  contentLengthHeader?: string | number | null
): Promise<UploadResult> {
  const lenErr = checkUploadContentLength(contentLengthHeader);
  if (lenErr) return lenErr;

  if (!dataUrl) return { ok: false, status: 400, error: "Missing dataUrl" };
  // Reject oversized payloads BEFORE base64-decoding into memory — base64 inflates
  // ~33%, so cap the string length first to avoid buffering a huge body (DoS guard).
  if (dataUrl.length > MAX_BYTES * 1.4 + 100) {
    return { ok: false, status: 413, error: "Image too large" };
  }

  const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!m || !ALLOWED_IMAGE_TYPES.includes(m[1] as AllowedImageMime)) {
    return { ok: false, status: 400, error: "Unsupported image" };
  }
  const contentType = m[1] as AllowedImageMime;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_BYTES) {
    return { ok: false, status: 413, error: "Image too large" };
  }

  const detected = detectImageMime(buf);
  if (!detected || detected !== contentType) {
    return { ok: false, status: 400, error: "Unsupported or mismatched image content" };
  }

  const ext = contentType.split("/")[1] || "bin";
  const key = `projects/${randomUUID()}.${ext}`;
  await putObject(key, buf, contentType);
  return { ok: true, key };
}
