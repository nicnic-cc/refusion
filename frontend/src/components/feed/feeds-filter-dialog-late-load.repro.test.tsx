// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Feed, Group, GroupFilter } from "@/lib/api";
import { Route as FeedsRoute } from "@/routes/feeds";

const api = vi.hoisted(() => ({
  groupList: vi.fn(),
  feedList: vi.fn(),
  feedFilterList: vi.fn(),
  groupFilterList: vi.fn(),
  groupFilterPreview: vi.fn(),
  globalFilterGet: vi.fn(),
  hiddenCountsGet: vi.fn(),
  webhookList: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  groupAPI: { list: api.groupList },
  feedAPI: { list: api.feedList },
  feedFilterAPI: { list: api.feedFilterList },
  groupFilterAPI: {
    list: api.groupFilterList,
    preview: api.groupFilterPreview,
  },
  globalFilterAPI: { get: api.globalFilterGet },
  hiddenCountsAPI: { get: api.hiddenCountsGet },
  webhookAPI: { list: api.webhookList },
}));

vi.mock("@/components/feed/feeds-virtual-list", () => ({
  FeedsVirtualList: ({
    visibleGroups,
    onOpenGroupFilter,
  }: {
    visibleGroups: Array<{ group: Group }>;
    onOpenGroupFilter: (id: number) => void;
  }) => (
    <div>
      {visibleGroups.map(({ group }) => (
        <button
          key={group.id}
          type="button"
          onClick={() => onOpenGroupFilter(group.id)}
        >
          {`Open folder filter ${group.name}`}
        </button>
      ))}
    </div>
  ),
}));

const GROUP: Group = { id: 1, name: "Tech", created_at: 0, updated_at: 0 };
const FEED = {
  id: 10,
  group_id: 1,
  name: "Feed 10",
  link: "https://feed-10.example.com/rss.xml",
  site_url: "https://feed-10.example.com",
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
} as Feed;

const SAVED_FILTER: GroupFilter = {
  group_id: 1,
  enabled: true,
  action: "remove",
  join: "and",
  whole_words: false,
  conditions: [{ trigger: "title", operator: "contains", value: "sponsor" }],
  updated_at: 0,
};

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
  api.groupList.mockResolvedValue({ data: [GROUP] });
  api.feedList.mockResolvedValue({ data: [FEED] });
  api.feedFilterList.mockResolvedValue({ data: [] });
  api.groupFilterPreview.mockResolvedValue({
    data: { items: [], hidden: 0, checked: 0 },
  });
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

describe("FeedsPage folder FilterDialog late groupFilterAPI load", () => {
  // The dialog shell opens at once, but no editable form mounts before the
  // list settles: a blank form could save over a filter the user never saw.
  it("holds the form until groupFilterAPI.list settles, then shows the saved condition", async () => {
    const filterGate = deferred<{ data: GroupFilter[] }>();
    api.groupFilterList.mockReturnValue(filterGate.promise);

    renderFeedsPage(queryClient);

    const openBtn = await screen.findByRole("button", {
      name: "Open folder filter Tech",
    });
    fireEvent.click(openBtn);

    // The shell is open...
    await screen.findByText("Folder filter");
    // ...but nothing editable can save from yet.
    expect(screen.queryByLabelText("Condition value")).toBeNull();
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();

    filterGate.resolve({ data: [SAVED_FILTER] });

    const valueInput = (await screen.findByLabelText(
      "Condition value",
    )) as HTMLInputElement;
    expect(valueInput.value).toBe("sponsor");
  });

  // When groupFilterAPI.list() resolves before opening the dialog, the saved condition shows.
  it("control: displays the saved condition when groupFilterAPI.list resolves first", async () => {
    api.groupFilterList.mockResolvedValue({ data: [SAVED_FILTER] });

    renderFeedsPage(queryClient);

    const openBtn = await screen.findByRole("button", {
      name: "Open folder filter Tech",
    });
    await vi.waitFor(() => {
      expect(api.groupFilterList).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    fireEvent.click(openBtn);

    const valueInput = (await screen.findByLabelText(
      "Condition value",
    )) as HTMLInputElement;
    expect(valueInput.value).toBe("sponsor");
  });

  // A first-load failure shows the request error with a retry, never a form
  // that could save over the filter list the app could not read.
  it("shows a retryable error when groupFilterAPI.list fails initially", async () => {
    let listCalls = 0;
    api.groupFilterList.mockImplementation(() => {
      listCalls += 1;
      return listCalls === 1
        ? Promise.reject(new Error("list is offline"))
        : Promise.resolve({ data: [SAVED_FILTER] });
    });

    renderFeedsPage(queryClient);

    const openBtn = await screen.findByRole("button", {
      name: "Open folder filter Tech",
    });
    fireEvent.click(openBtn);

    await screen.findByText("The filter request failed. Try again.");
    expect(screen.queryByLabelText("Condition value")).toBeNull();
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    const valueInput = (await screen.findByLabelText(
      "Condition value",
    )) as HTMLInputElement;
    expect(valueInput.value).toBe("sponsor");
  });
});
