// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { queryKeys } from "@/queries/keys";
import { CoverageWebhookEditor, FeedWebhookMarker } from "./webhook-coverage";

function createQueryClient() {
  const qc = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  qc.setQueryData(queryKeys.groups.list(), []);
  qc.setQueryData(queryKeys.feeds.list(), []);
  qc.setQueryData(["webhooks"], []);
  return qc;
}

afterEach(cleanup);

describe("CoverageWebhookEditor unmount state cleanup", () => {
  // Control: clicking a webhook marker while mounted opens the editor dialog.
  it("control: clicking a webhook marker opens the editor dialog", () => {
    const qc = createQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <FeedWebhookMarker feedId={7} hooks={[]} />
        <CoverageWebhookEditor />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add webhook" }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Unmounting CoverageWebhookEditor while open must reset its store so remounting starts closed.
  it("does not reopen a previously open editor after unmount and remount", () => {
    const qc = createQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <FeedWebhookMarker feedId={7} hooks={[]} />
        <CoverageWebhookEditor />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add webhook" }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    unmount();

    render(
      <QueryClientProvider client={qc}>
        <CoverageWebhookEditor />
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
