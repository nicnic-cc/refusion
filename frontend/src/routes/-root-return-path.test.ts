// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { isRedirect } from "@tanstack/react-router";
import { APIError } from "@/lib/api";

const status = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  sessionAPI: { status },
}));
vi.mock("@/lib/settings-sync", () => ({
  prefetchRemoteSettings: vi.fn(),
  pullRemoteSettings: vi.fn(async () => {}),
  resetSettingsPull: vi.fn(),
  useRemoteThemeSync: vi.fn(),
}));

import { Route, resetSessionGuard } from "./__root";

type BeforeLoad = (ctx: { location: { pathname: string; href: string } }) => Promise<void>;
const beforeLoad = Route.options.beforeLoad as unknown as BeforeLoad;

async function caught(location: { pathname: string; href: string }) {
  try {
    await beforeLoad({ location });
    return null;
  } catch (error) {
    if (!isRedirect(error)) throw error;
    return error.options;
  }
}

afterEach(() => {
  resetSessionGuard();
  sessionStorage.clear();
  status.mockReset();
});

// Both login paths land on a guarded route afterwards: the password form
// navigates to the article list, and the OIDC callback redirects to "/".
describe("root guard return path", () => {
  it.each(["/all", "/"])("brings a logged-out link back after login landing on %s", async (landing) => {
    const link = "/feeds/12/all?article=3481";
    status.mockRejectedValueOnce(new APIError(401, "unauthorized", false));
    expect(await caught({ pathname: "/feeds/12/all", href: link })).toMatchObject({ to: "/login" });

    status.mockResolvedValue({});
    expect(await caught({ pathname: landing, href: landing })).toMatchObject({ href: link });
    expect(await caught({ pathname: link, href: link })).toBeNull();
  });
});
