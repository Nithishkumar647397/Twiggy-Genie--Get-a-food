"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export function NavLinks() {
  const pathname = usePathname();
  const router = useRouter();
  const [signedIn, setSignedIn] = useState<boolean>(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/profile", { cache: "no-store" })
      .then((res) => {
        if (active) setSignedIn(res.ok);
      })
      .catch(() => {
        if (active) setSignedIn(false);
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  async function onLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      setSignedIn(false);
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <nav className="nav-links" aria-label="Primary">
      <Link href="/chat" className="nav-link">
        Chat
      </Link>
      <Link href="/profile" className="nav-link">
        Profile
      </Link>
      {signedIn ? (
        <button
          type="button"
          className="secondary nav-btn"
          onClick={() => void onLogout()}
          disabled={loggingOut}
        >
          {loggingOut ? "Logging out..." : "Log out"}
        </button>
      ) : (
        <>
          <Link href="/login" className="nav-link">
            Log in
          </Link>
          <Link href="/signup" className="btn nav-btn">
            Sign up
          </Link>
        </>
      )}
    </nav>
  );
}
