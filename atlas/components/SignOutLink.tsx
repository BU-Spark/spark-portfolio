"use client";
// Sign out in one click. A plain <a href="/api/auth/signout"> used to land on
// Auth.js's unstyled "Are you sure?" page (now /signout); signOut() posts with the
// CSRF token itself. Pass `className` for a button look instead of the text link.
import { signOut } from "next-auth/react";

export default function SignOutLink({
  callbackUrl = "/wrap-up",
  label = "Sign out",
  className,
}: {
  callbackUrl?: string;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl })}
      className={className}
      style={className ? undefined : { background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", textDecoration: "underline", cursor: "pointer" }}
    >
      {label}
    </button>
  );
}
