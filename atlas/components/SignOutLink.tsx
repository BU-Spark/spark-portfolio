"use client";
// Sign out in one click. A plain <a href="/api/auth/signout"> lands on Auth.js's
// unstyled "Are you sure?" page; signOut() posts with the CSRF token itself.
import { signOut } from "next-auth/react";

export default function SignOutLink({ callbackUrl = "/wrap-up" }: { callbackUrl?: string }) {
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl })}
      style={{ background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", textDecoration: "underline", cursor: "pointer" }}
    >
      Sign out
    </button>
  );
}
