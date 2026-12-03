// Read a Google Doc in the BROWSER as the signed-in admin.
//
// PDs are bu.edu-restricted, so the server can't read them. The admin's browser
// can: Google Identity Services hands it a short-lived Drive-read token
// (incremental consent, asked the first time only), and the doc is fetched
// straight from Google. The token lives in this module's memory for the tab's
// lifetime and never reaches our server. Shared by the edit page's "Fetch blurb"
// and the "Import from PDs" page.

// drive.readonly covers the export endpoint for any doc the user can already
// open. drive.file would only cover files picked through the Picker. On an
// internal Workspace OAuth app this scope needs no Google verification.
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const GSI_SRC = "https://accounts.google.com/gsi/client";

/** The file id from a docs.google.com/document/d/<id>/… link, or a bare id. */
export function docIdFromUrl(url: string): string | null {
  const m = url.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  const bare = url.trim();
  return /^[a-zA-Z0-9_-]{20,}$/.test(bare) ? bare : null;
}

// GIS token-client types are loose; declare just what we touch.
interface TokenClient {
  requestAccessToken: (opts?: { prompt?: string }) => void;
  callback: (resp: { access_token?: string; error?: string }) => void;
}
declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            callback: (resp: { access_token?: string; error?: string }) => void;
          }) => TokenClient;
        };
      };
    };
  }
}

let gsiPromise: Promise<void> | null = null;
function loadGsi(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gsiPromise) return gsiPromise;
  gsiPromise = new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GSI_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gsiPromise = null;
      reject(new Error("Failed to load Google Identity Services."));
    };
    document.head.appendChild(s);
  });
  return gsiPromise;
}

let token: string | null = null;
let client: TokenClient | null = null;
// One consent popup at a time: concurrent callers share it.
let pending: Promise<string> | null = null;

async function getToken(clientId: string): Promise<string> {
  if (token) return token;
  if (pending) return pending;
  pending = (async () => {
    await loadGsi();
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) throw new Error("Google Identity Services unavailable.");
    return new Promise<string>((resolve, reject) => {
      if (!client) client = oauth2.initTokenClient({ client_id: clientId, scope: SCOPE, callback: () => {} });
      client.callback = (resp) => {
        if (resp.error || !resp.access_token) return reject(new Error(resp.error || "Authorization was cancelled."));
        token = resp.access_token;
        resolve(resp.access_token);
      };
      // No prompt param → consent only the first time, then silent.
      client.requestAccessToken();
    });
  })().finally(() => {
    pending = null;
  });
  return pending;
}

/** GET a Drive API URL as the user; one retry with a fresh token on 401. */
async function driveGet(clientId: string, url: string): Promise<Response> {
  let res = await fetch(url, { headers: { Authorization: `Bearer ${await getToken(clientId)}` } });
  if (res.status === 401) {
    token = null;
    res = await fetch(url, { headers: { Authorization: `Bearer ${await getToken(clientId)}` } });
  }
  if (res.status === 403 || res.status === 404) {
    throw new Error("Couldn't open that doc with your Google account. Check you have access, and that it's a Google Doc (not a PDF or Word file).");
  }
  if (!res.ok) throw new Error(`Google returned ${res.status}. Try again.`);
  return res;
}

/** The doc exported as `mime` (text/plain is what the PD parser is tuned on). */
export async function exportDoc(clientId: string, id: string, mime: "text/plain" | "text/html"): Promise<string> {
  const res = await driveGet(clientId, `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(mime)}`);
  return res.text();
}

/** The doc's title in Drive. */
export async function docName(clientId: string, id: string): Promise<string> {
  const res = await driveGet(clientId, `https://www.googleapis.com/drive/v3/files/${id}?fields=name&supportsAllDrives=true`);
  return ((await res.json()) as { name?: string }).name || id;
}
