// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Feed, FeedFilter, Group } from "@/lib/api";
import { FilterDialog, type FilterTarget } from "./filter-dialog";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(target: FilterTarget, filter?: FeedFilter) {
  const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async () =>
      new Response(
        JSON.stringify({ data: { checked: 0, hidden: 0, items: [] } }),
        { headers: { "Content-Type": "application/json" } },
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FilterDialog
        target={target}
        filter={filter}
        open
        onOpenChange={() => {}}
      />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Condition value" }), {
    target: { value: "sponsored" },
  });
  return fetchMock;
}

// Each kind previews against its own route; only global lacks Remove/Keep.
describe("FilterDialog target kinds", () => {
  it.each([
    [{ kind: "feed", feed: { id: 5, name: "Harbor Notes" } as Feed }, "/feeds/5/filter/preview", true],
    [{ kind: "group", group: { id: 3, name: "Tide Tables" } as Group }, "/groups/3/filter/preview", true],
    [{ kind: "global" }, "/global-filter/preview", false],
  ] as [FilterTarget, string, boolean][])(
    "%o previews at %s",
    async (target, path, hasKeep) => {
      const fetchMock = setup(target);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(String(fetchMock.mock.calls[0][0])).toContain(path);
      expect(!!screen.queryByRole("tab", { name: "Keep articles" })).toBe(
        hasKeep,
      );
    },
  );
});

// The row switch moved here, into the footer. It is form state, saved by
// Save with the rule, like the webhook editor's switch.
describe("FilterDialog on/off switch", () => {
  const saved = {
    action: "remove",
    join: "or",
    whole_words: false,
    conditions: [{ trigger: "title", operator: "contains", value: "ad" }],
    enabled: true,
  } as unknown as FeedFilter;

  it("starts on for a new filter", () => {
    setup({ kind: "global" });
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });

  // The switch is saved with the rule, so a flip alone sends nothing.
  it.each([
    [{ kind: "feed", feed: { id: 5, name: "Harbor Notes" } as Feed }, "/feeds/5/filter"],
    [{ kind: "group", group: { id: 3, name: "Tide Tables" } as Group }, "/groups/3/filter"],
    [{ kind: "global" }, "/global-filter"],
  ] as [FilterTarget, string][])("%o saves enabled: false to %s", async (target, path) => {
    const fetchMock = setup(target, saved);
    fireEvent.click(screen.getByRole("switch"));
    const sentTo = (method: string) =>
      fetchMock.mock.calls.filter(
        ([url, init]) => String(url).endsWith(path) && init?.method === method,
      );
    expect(sentTo("PATCH")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(sentTo("PUT")).toHaveLength(1));
    expect(JSON.parse(String(sentTo("PUT")[0][1]?.body)).enabled).toBe(false);
  });
});
