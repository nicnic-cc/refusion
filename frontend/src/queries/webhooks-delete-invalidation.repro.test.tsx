// @vitest-environment jsdom
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { feedAPI, groupAPI, webhookAPI, type Webhook } from "@/lib/api";
import { useDeleteFeed } from "./feeds";
import { useDeleteGroup } from "./groups";
import { useDeleteWebhook } from "./webhooks";

vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  feedAPI: { delete: vi.fn() },
  groupAPI: { delete: vi.fn() },
  webhookAPI: { delete: vi.fn() },
}));

const webhooksKey = ["webhooks"] as const;

function setup() {
  const qc = new QueryClient();
  qc.setQueryData(webhooksKey, [
    {
      id: 1,
      name: "hook",
      enabled: true,
      scope_all: false,
      scopes: [{ feed_id: 10 }, { group_id: 5 }],
    } as Webhook,
  ]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper };
}

describe("webhook query invalidation on feed or group deletion", () => {
  // Deleting a feed removes its scope from webhooks on the server, so the webhooks cache must invalidate.
  it("useDeleteFeed invalidates the webhooks query", async () => {
    vi.mocked(feedAPI.delete).mockResolvedValue(undefined as never);
    const { qc, wrapper } = setup();
    const { result } = renderHook(() => useDeleteFeed(), { wrapper });

    await act(() => result.current.mutateAsync(10));

    expect(qc.getQueryState(webhooksKey)?.isInvalidated).toBe(true);
  });

  // Deleting a group removes its scope from webhooks on the server, so the webhooks cache must invalidate.
  it("useDeleteGroup invalidates the webhooks query", async () => {
    vi.mocked(groupAPI.delete).mockResolvedValue(undefined as never);
    const { qc, wrapper } = setup();
    const { result } = renderHook(() => useDeleteGroup(), { wrapper });

    await act(() => result.current.mutateAsync(5));

    expect(qc.getQueryState(webhooksKey)?.isInvalidated).toBe(true);
  });

  // Control: deleting a webhook already invalidates the webhooks query.
  it("control: useDeleteWebhook invalidates the webhooks query", async () => {
    vi.mocked(webhookAPI.delete).mockResolvedValue(undefined as never);
    const { qc, wrapper } = setup();
    const { result } = renderHook(() => useDeleteWebhook(), { wrapper });

    await act(() => result.current.mutateAsync(1));

    expect(qc.getQueryState(webhooksKey)?.isInvalidated).toBe(true);
  });
});
