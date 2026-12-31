// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route as FeedsRoute } from "@/routes/feeds";

const api = vi.hoisted(() => ({
  groupList: vi.fn(),
  feedList: vi.fn(),
  feedFilterList: vi.fn(),
  groupFilterList: vi.fn(),
  globalFilterGet: vi.fn(),
  hiddenCountsGet: vi.fn(),
  webhookList: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  groupAPI: { list: api.groupList },
  feedAPI: { list: api.feedList },
  feedFilterAPI: { list: api.feedFilterList },
  groupFilterAPI: { list: api.groupFilterList },
  globalFilterAPI: { get: api.globalFilterGet },
  hiddenCountsAPI: { get: api.hiddenCountsGet },
  webhookAPI: { list: api.webhookList },
}));

vi.mock("@/components/feed/feeds-virtual-list", () => ({
  FeedsVirtualList: () => <div data-testid="feed-rows" />,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderFeedsPage(queryClient: QueryClient) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const { loader, pendingMs, pendingMinMs, pendingComponent } = FeedsRoute.options;
  const feedsRoute = createRoute({
    getParentRoute: () => root,
    path: "/feeds",
    loader: loader as (() => void) | undefined,
    pendingMs,
    pendingMinMs,
    pendingComponent,
  }).lazy(() => import("@/routes/feeds.lazy").then((mod) => mod.Route));
  const router = createRouter({
    routeTree: root.addChildren([feedsRoute]),
    history: createMemoryHistory({ initialEntries: ["/feeds"] }),
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

let queryClient: QueryClient;

beforeAll(async () => {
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
  await import("@/routes/feeds.lazy");
});

beforeEach(() => {
  vi.clearAllMocks();
  api.feedFilterList.mockResolvedValue({ data: [] });
  api.groupFilterList.mockResolvedValue({ data: [] });
  api.globalFilterGet.mockResolvedValue({ data: null });
  api.hiddenCountsGet.mockResolvedValue({ data: {} });
  api.webhookList.mockResolvedValue({ data: [] });
  queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 0, retry: 0 } },
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe("FeedsPage cold load grace window", () => {
  // During the 300 ms grace window while groups and feeds are still loading,
  // the page must not render "No feeds match your filters".
  it("does not flash 'No feeds match your filters' during initial load", async () => {
    const groupsGate = deferred<{ data: [] }>();
    const feedsGate = deferred<{ data: [] }>();
    api.groupList.mockReturnValue(groupsGate.promise);
    api.feedList.mockReturnValue(feedsGate.promise);

    renderFeedsPage(queryClient);

    // Wait for the page to actually mount (heading rendered, so the skeleton
    // is not showing) instead of a fixed delay, so the assertion below cannot
    // pass merely because the lazy route has not rendered anything yet.
    await screen.findByText("Manage Feeds");
    expect(screen.queryByText("No feeds match your filters")).toBeNull();

    groupsGate.resolve({ data: [] });
    feedsGate.resolve({ data: [] });
  });

  // Once groups and feeds resolve with empty arrays, the empty-state message renders.
  it("control: renders the empty-state message after resolving with no feeds", async () => {
    api.groupList.mockResolvedValue({ data: [] });
    api.feedList.mockResolvedValue({ data: [] });

    renderFeedsPage(queryClient);

    expect(
      await screen.findByText(
        "No feeds yet. Use Add above to create your first feed.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("No feeds match your filters")).toBeNull();
  });
});
