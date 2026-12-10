"use client";
// Guards against losing unsaved edits. While `isDirty`:
//   - adds a native beforeunload warning (tab close / reload / external nav)
//   - guardedPush(href) asks before an in-app router.push
//   - asks before a same-origin <a> click (in-page <Link>s, the rail)
//
// Two modes:
//   useUnsavedGuard(dirty)                      → window.confirm (legacy screens)
//   useUnsavedGuard(dirty, { onSave, changed }) → the redesign's UnsavedDialog
//     (Save and leave / Leave without saving / Keep editing). Render the returned
//     `dialog` somewhere in the page. onSave returns false (or throws) when the
//     save failed; the dialog then says so and keeps the edits.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { UnsavedDialog } from "@/components/ui/dialogs";

const LEGACY_PROMPT = "You have unsaved changes. Leave this page and discard them?";

export interface UnsavedGuardOptions {
  onSave: () => Promise<boolean | void> | boolean | void;
  /** Field labels that changed, for "You changed X and Y". */
  changed?: readonly string[];
  /** What is being edited, e.g. the project title. */
  subject?: string;
}

export function useUnsavedGuard(
  isDirty: boolean,
  opts?: UnsavedGuardOptions
): { guardedPush: (href: string) => void; dialog: ReactNode } {
  const router = useRouter();
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const useDialog = !!opts?.onSave;
  const [pending, setPending] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Returns true when navigation may go ahead right now.
  const ask = useCallback(
    (href: string): boolean => {
      if (!useDialog) return window.confirm(LEGACY_PROMPT);
      setError(null);
      setPending(href);
      return false;
    },
    [useDialog]
  );

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Required for the prompt to show in some browsers.
      e.returnValue = "";
    };
    // beforeunload never fires on client-side navigation, so also ask on
    // same-origin <a> clicks (Next <Link>, rail). Capture phase on document runs
    // before React's root listener, so cancelling here stops Link's handler.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement) || a.hasAttribute("download")) return;
      if (a.target && a.target !== "_self") return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // Same-page hash jumps don't leave the form.
      const here = window.location;
      if (url.pathname === here.pathname && url.search === here.search && url.hash) return;
      if (!ask(url.pathname + url.search + url.hash)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [isDirty, ask]);

  const guardedPush = useCallback(
    (href: string) => {
      if (isDirty && !ask(href)) return;
      router.push(href);
    },
    [isDirty, ask, router]
  );

  const leave = (href: string) => {
    setPending(null);
    router.push(href);
  };

  const dialog = useDialog ? (
    <UnsavedDialog
      open={pending != null}
      changed={opts?.changed}
      subject={opts?.subject}
      saving={saving}
      error={error}
      onKeepEditing={() => setPending(null)}
      onDiscard={() => pending && leave(pending)}
      onSave={async () => {
        const href = pending;
        if (!href) return;
        setSaving(true);
        setError(null);
        try {
          const ok = await optsRef.current?.onSave();
          if (ok === false) setError("Not saved. Your edits are still here.");
          else leave(href);
        } catch {
          setError("Not saved: the connection dropped. Your edits are still here.");
        } finally {
          setSaving(false);
        }
      }}
    />
  ) : null;

  return { guardedPush, dialog };
}
