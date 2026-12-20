// The page a logged-out visitor asked for, kept across the login. It lives in
// sessionStorage rather than a ?next= param so it also survives the OIDC round
// trip, which leaves the app and comes back on "/" after the callback.
const KEY = "refusion.returnPath";

// Only same-origin paths may come back out, or a crafted link could send a
// freshly logged-in visitor to another site.
export function safeReturnPath(raw: string | null): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin || url.pathname === "/login" || url.pathname === "/") {
    return null;
  }
  return url.pathname + url.search + url.hash;
}

export function rememberReturnPath(path: string): void {
  const safe = safeReturnPath(path);
  try {
    if (safe) sessionStorage.setItem(KEY, safe);
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked (private mode); login then lands on the home page.
  }
}

// A session that expires mid-use lands here from the global 401 handler; the
// page is kept so the next login brings the reader back to it.
export function sendToLogin(): void {
  const { pathname, search, hash } = window.location;
  if (pathname !== "/login") rememberReturnPath(pathname + search + hash);
  window.location.href = "/login";
}

export function takeReturnPath(): string | null {
  try {
    const stored = sessionStorage.getItem(KEY);
    if (stored === null) return null;
    sessionStorage.removeItem(KEY);
    return safeReturnPath(stored);
  } catch {
    return null;
  }
}
