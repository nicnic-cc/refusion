import {
  createRootRoute,
  Outlet,
  redirect,
  useMatches,
} from "@tanstack/react-router";
import { SharedTooltipRoot } from "@/components/common/shared-tooltip";
import { AppLayout } from "@/components/layout/app-layout";
import { APIError, sessionAPI } from "@/lib/api";
import {
  prefetchRemoteSettings,
  pullRemoteSettings,
  resetSettingsPull,
  useRemoteThemeSync,
} from "@/lib/settings-sync";
import { rememberReturnPath, takeReturnPath } from "@/lib/return-path";

// A positive probe is cached for the lifetime of the document so SPA
// navigations don't re-hit the network; a fresh page load re-checks. A session
// that expires mid-session is still caught by the global 401 interceptor.
let sessionVerified = false;

// Sign-out navigates full-page to /login, which discards this module's state
// anyway; resetting here keeps the guard honest even if the navigation is
// ever changed back to an in-app (SPA) one.
export function resetSessionGuard() {
  sessionVerified = false;
  resetSettingsPull();
}

async function hasValidSession(): Promise<boolean> {
  if (sessionVerified) {
    return true;
  }

  try {
    await sessionAPI.status();
    sessionVerified = true;
    return true;
  } catch (error) {
    // Only an explicit 401 means "not signed in". Server errors and network
    // failures (which throw before an APIError exists) leave the user where
    // they are; the global 401 interceptor still handles a session that turns
    // out to be invalid.
    return !(error instanceof APIError && error.status === 401);
  }
}

export const Route = createRootRoute({
  beforeLoad: async ({ location }) => {
    if (location.pathname === "/login") {
      return;
    }

    // The settings GET overlaps the session probe to save a round trip.
    void prefetchRemoteSettings();
    if (!(await hasValidSession())) {
      resetSettingsPull();
      rememberReturnPath(location.href);
      throw redirect({ to: "/login" });
    }
    const returnPath = takeReturnPath();
    if (returnPath) {
      throw redirect({ href: returnPath, replace: true });
    }

    // Applies synced preferences before the first authenticated screen
    // renders; page size participates in the article query keys, so applying
    // it later would restart queries that already started loading.
    await pullRemoteSettings();
  },
  component: RootLayout,
});

function RootLayout() {
  useRemoteThemeSync();
  const isLogin = useMatches({
    select: (ms) => ms.some((m) => m.routeId === "/login"),
  });
  // One layout above the pages keeps the sidebar mounted across navigation.
  return (
    <>
      <SharedTooltipRoot />
      {isLogin ? (
        <Outlet />
      ) : (
        <AppLayout>
          <Outlet />
        </AppLayout>
      )}
    </>
  );
}
