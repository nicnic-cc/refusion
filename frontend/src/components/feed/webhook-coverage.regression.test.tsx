// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { Webhook } from "@/lib/api";
import { AllFeedsWebhooksRow } from "./webhook-coverage";

function webhook(over: Partial<Webhook>): Webhook {
  return {
    id: 9,
    name: "Night digest",
    enabled: true,
    scope_all: true,
    scopes: [],
    ...over,
  } as Webhook;
}

beforeAll(() => {
  window.matchMedia = (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
});

function renderRow(webhooks: Webhook[]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  qc.setQueryData(["webhooks"], webhooks);
  return render(
    <QueryClientProvider client={qc}>
      <AllFeedsWebhooksRow />
    </QueryClientProvider>,
  );
}

describe("switched-off all-feeds webhook", () => {
  // A switched-off all-feeds webhook stays listed on Manage feeds, marked off.
  it("renders the row with the webhook name and its (off) marker", async () => {
    renderRow([webhook({ enabled: false, scope_all: true, scopes: [] })]);

    await screen.findByText("Webhooks for all feeds");
    expect(screen.getByText(/Night digest/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Webhooks: Night digest (off)" }),
    ).toBeTruthy();
  });

  // Control: an enabled all-feeds webhook shows the row today.
  it("control: renders the row for an enabled all-feeds webhook", async () => {
    renderRow([webhook({ enabled: true, scope_all: true, scopes: [] })]);

    await screen.findByText("Webhooks for all feeds");
    expect(screen.getByText("Night digest")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Webhooks: Night digest" }),
    ).toBeTruthy();
  });
});
