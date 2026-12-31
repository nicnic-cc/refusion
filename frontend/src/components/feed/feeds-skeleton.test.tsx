// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Feed, Group } from "@/lib/api";
import { queryKeys } from "@/queries/keys";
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

// The virtual list measures the scroll viewport, which jsdom cannot do; the
// skeleton tests only care that page content replaces the skeleton.
vi.mock("@/components/feed/feeds-virtual-list", () => ({
  FeedsVirtualList: () => <div data-testid="feed-rows" />,
}));

function makeGroup(id: number, name: string): Group {
  return { id, name, created_at: 0, updated_at: 0 };
}

function makeFeed(id: number, groupId: number): Feed {
  return {
    id,
    group_id: groupId,
    name: `Feed ${id}`,
    link: `https://feed-${id}.example.com/rss.xml`,
    site_url: `https://feed-${id}.example.com`,
    suspended: false,
    default_view: "feed",
    open_permalink: false,
    created_at: 0,
    updated_at: 0,
    fetch_state: {
      expires_at: 0,
      last_checked_at: 0,
      next_check_at: 0,
      last_http_status: 200,
      retry_after_until: 0,
      last_success_at: 0,
      last_error_at: 0,
      consecutive_failures: 0,
    },
    unread_count: 0,
    item_count: 0,
  };
}

const GROUPS = [makeGroup(1, "Tech"), makeGroup(2, "News")];
const FEEDS = [makeFeed(11, 1), makeFeed(12, 1), makeFeed(13, 2)];

function resolvedData() {
  api.groupList.mockResolvedValue({ data: GROUPS });
  api.feedList.mockResolvedValue({ data: FEEDS });
  api.feedFilterList.mockResolvedValue({ data: [] });
  api.groupFilterList.mockResolvedValue({ data: [] });
  api.globalFilterGet.mockResolvedValue({ data: null });
  api.hiddenCountsGet.mockResolvedValue({ data: {} });
  api.webhookList.mockResolvedValue({ data: [] });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

// Builds a router whose /feeds route is a fresh copy of the production route
// definition, so each test drives the real lazy chunk and pendingComponent
// option without shared mutable state.
function buildRouter(options: {
  lazyGate?: Promise<unknown>;
  initialEntry?: string;
}) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <div data-testid="home" />,
  });
  // Carry the production pending-mechanism options from feeds.tsx into a
  // fresh route per test, so the shipped gate and skeleton are exercised
  // without mutating the shared file-route singleton. Named keys instead of a
  // blind spread: the registered route's generic options do not type-check
  // against a locally built tree. Should the pending mechanism rename one of
  // these, the cold-navigation test below goes red.
  const { loader, pendingMs, pendingMinMs, pendingComponent } = FeedsRoute.options;
  const feedsRoute = createRoute({
    getParentRoute: () => root,
    path: "/feeds",
    // The registered loader's context type is bound to the generated tree's
    // root; the runtime no-op loader fits any route, so hand it over unbound.
    loader: loader as (() => void) | undefined,
    pendingMs,
    pendingMinMs,
    pendingComponent,
  }).lazy(() =>
    Promise.resolve(options.lazyGate)
      .then(() => import("@/routes/feeds.lazy"))
      .then((mod) => mod.Route),
  );
  return createRouter({
    routeTree: root.addChildren([home, feedsRoute]),
    history: createMemoryHistory({
      initialEntries: [options.initialEntry ?? "/"],
    }),
  });
}

function renderAt(router: ReturnType<typeof buildRouter>, queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

let queryClient: QueryClient;

// FeedsPage reads media queries and scroll measurements; jsdom has neither.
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
  // Pay the page chunk's compile cost once up front, so each test's timings
  // measure the router's pending window instead of vitest transforming the
  // module graph mid-test.
  await import("@/routes/feeds.lazy");
});

beforeEach(() => {
  api.groupList.mockReset();
  api.feedList.mockReset();
  api.feedFilterList.mockReset();
  api.groupFilterList.mockReset();
  api.globalFilterGet.mockReset();
  api.hiddenCountsGet.mockReset();
  api.webhookList.mockReset();
  resolvedData();
  queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 0, retry: 0 } },
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe("Manage feeds loading skeleton", () => {
  it("shows the skeleton while a cold /feeds navigation loads the lazy chunk", async () => {
    const gate = deferred<void>();
    const router = buildRouter({ lazyGate: gate.promise });
    renderAt(router, queryClient);

    await waitFor(() => expect(screen.getByTestId("home")).toBeTruthy());

    // Not awaited: the navigation stays pending until the chunk is released.
    void router.navigate({ to: "/feeds" });

    // The route's pendingMs is 0, so the default 1 s findBy wait outlasts the
    // router's pending-commit delay several times over.
    expect(await screen.findByTestId("feeds-skeleton")).toBeTruthy();
    expect(screen.queryByTestId("feed-rows")).toBeNull();

    gate.resolve();
    expect(await screen.findByTestId("feed-rows")).toBeTruthy();
    expect(screen.queryByTestId("feeds-skeleton")).toBeNull();
  });

  it("shows the skeleton only after 300 ms of data loading, then swaps in content", async () => {
    const gate = deferred<void>();
    api.groupList.mockReturnValue(gate.promise.then(() => ({ data: GROUPS })));
    api.feedList.mockReturnValue(gate.promise.then(() => ({ data: FEEDS })));

    const router = buildRouter({ initialEntry: "/feeds" });
    renderAt(router, queryClient);

    // Below the 300 ms delay: a load this fast must not show the skeleton.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByTestId("feeds-skeleton")).toBeNull();

    // Loading stays open past the delay, so the skeleton takes over.
    expect(
      await screen.findByTestId("feeds-skeleton", {}, { timeout: 3000 }),
    ).toBeTruthy();

    gate.resolve();
    expect(await screen.findByTestId("feed-rows")).toBeTruthy();
    expect(screen.queryByTestId("feeds-skeleton")).toBeNull();
  });

  it("does not flash the skeleton while a warm visit refetches cached data", async () => {
    // The refetch stays held open: isFetching is true for the whole window
    // while isLoading stays false, which is what must keep the skeleton away.
    const held = deferred<void>();
    api.groupList.mockReturnValue(held.promise.then(() => ({ data: GROUPS })));
    api.feedList.mockReturnValue(held.promise.then(() => ({ data: FEEDS })));

    queryClient.setQueryData(queryKeys.groups.list(), GROUPS);
    queryClient.setQueryData(queryKeys.feeds.list(), FEEDS);

    const router = buildRouter({ initialEntry: "/feeds" });
    renderAt(router, queryClient);

    // Cached data paints the page at once, and the mount refetch starts.
    expect(await screen.findByTestId("feed-rows")).toBeTruthy();
    await waitFor(() => {
      expect(api.groupList).toHaveBeenCalled();
      expect(api.feedList).toHaveBeenCalled();
    });

    // Past the 300 ms delay window with the refetch still open: a skeleton
    // here would mean isFetching, not isLoading, raised it.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByTestId("feeds-skeleton")).toBeNull();
    expect(screen.getByTestId("feed-rows")).toBeTruthy();

    held.resolve();
  });
});