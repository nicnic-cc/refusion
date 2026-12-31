// @vitest-environment jsdom
import { useRef, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Feed, Group } from "@/lib/api";
import type { Move } from "@/lib/reorder";
import { FilterDialog } from "./filter-dialog";
import { FeedsVirtualList, type VisibleFeedGroup } from "./feeds-virtual-list";

const t = (key: string, params?: Record<string, string | number>) => {
  if (key === "feeds.itemCount") return `${params?.count} items`;
  if (key === "filter.title.group") return `Filter ${params?.name}`;
  return key;
};

function makeGroup(id: number, name: string): Group {
  return { id, name, created_at: 0, updated_at: 0 };
}

function makeFeed(
  id: number,
  groupId: number,
  overrides: Partial<Feed> = {},
): Feed {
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
      last_checked_at: Math.floor(Date.now() / 1000) - 3600,
      next_check_at: 0,
      last_http_status: 200,
      retry_after_until: 0,
      last_success_at: 0,
      last_error_at: 0,
      consecutive_failures: 0,
    },
    unread_count: 1,
    item_count: 10,
    ...overrides,
  };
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
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.slot === "scroll-area-viewport" ? 1440 : 1400;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset.slot === "scroll-area-viewport") return 900;
      if (this.dataset.virtualKind === "group") return 44;
      if (this.dataset.virtualKind === "feed") return 56;
      return 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset.slot === "scroll-area-viewport") return 900;
      if (this.dataset.virtualKind === "group") return 44;
      if (this.dataset.virtualKind === "feed") return 56;
      return 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value(this: HTMLElement) {
      if (this.dataset.slot === "scroll-area-viewport") {
        return {
          width: 1440,
          height: 900,
          top: 0,
          left: 0,
          right: 1440,
          bottom: 900,
          x: 0,
          y: 0,
          toJSON() {},
        };
      }
      if (this.dataset.virtualKind === "group") {
        return {
          width: 1400,
          height: 44,
          top: 0,
          left: 0,
          right: 1400,
          bottom: 44,
          x: 0,
          y: 0,
          toJSON() {},
        };
      }
      if (this.dataset.virtualKind === "feed") {
        return {
          width: 1400,
          height: 56,
          top: 0,
          left: 0,
          right: 1400,
          bottom: 56,
          x: 0,
          y: 0,
          toJSON() {},
        };
      }
      return {
        width: 0,
        height: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON() {},
      };
    },
  });
});

afterEach(cleanup);

interface HarnessProps {
  groups: VisibleFeedGroup[];
  initialFilter?: "all" | "error" | "paused";
  initialReordering?: boolean;
  onMoveGroup?: (groupId: number, move: Move) => void;
  onMoveFeed?: (groupId: number, feedId: number, move: Move) => void;
  onRenameSaved?: (group: Group, name: string) => void;
}

function VirtualListHarness({
  groups,
  initialFilter = "all",
  initialReordering = false,
  onMoveGroup = vi.fn(),
  onMoveFeed = vi.fn(),
  onRenameSaved = vi.fn(),
}: HarnessProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "error" | "paused">(
    initialFilter,
  );
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [editingGroupName, setEditingGroupName] = useState("");
  const [isReordering, setIsReordering] = useState(initialReordering);
  const [filterGroupId, setFilterGroupId] = useState<number | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const visibleGroups = groups
    .map(({ group, feeds }) => ({
      group,
      feeds: feeds.filter((feed) => {
        if (search && !feed.name.toLowerCase().includes(search.toLowerCase())) {
          return false;
        }
        if (status === "error" && !feed.fetch_state.last_error) return false;
        if (status === "paused" && !feed.suspended) return false;
        return true;
      }),
    }))
    .filter(({ feeds }) => feeds.length > 0 || (!search && status === "all"));

  const filterGroup = groups.find((g) => g.group.id === filterGroupId)?.group;

  return (
    <QueryClientProvider client={new QueryClient()}>
      <input
        aria-label="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <button type="button" onClick={() => setStatus("error")}>
        filter-error
      </button>
      <button type="button" onClick={() => setStatus("paused")}>
        filter-paused
      </button>
      <button type="button" onClick={() => setStatus("all")}>
        filter-all
      </button>
      <button type="button" onClick={() => setIsReordering((prev) => !prev)}>
        toggle-reorder
      </button>
      <div
        ref={scrollRef}
        data-slot="scroll-area-viewport"
        style={{ height: 900, overflowY: "auto" }}
      >
        <FeedsVirtualList
          scrollRef={scrollRef}
          visibleGroups={visibleGroups}
          groupFiltersById={new Map()}
          feedFiltersById={new Map()}
          groupWebhooksById={new Map()}
          feedWebhooksById={new Map()}
          collapsedGroups={collapsed}
          editingGroupId={editingGroupId}
          editingGroupName={editingGroupName}
          isCompact={false}
          isMobile={false}
          mobileErrorTooltipFeedId={null}
          isReordering={isReordering}
          onMoveGroup={onMoveGroup}
          onMoveFeed={onMoveFeed}
          onOpenGroupFilter={(id) => {
            setFilterGroupId(id);
            setDialogOpen(true);
          }}
          onOpenFilter={vi.fn()}
          onToggleGroup={(groupId) =>
            setCollapsed((prev) => {
              const next = new Set(prev);
              if (next.has(groupId)) next.delete(groupId);
              else next.add(groupId);
              return next;
            })
          }
          onStartEditingGroup={(group) => {
            setEditingGroupId(group.id);
            setEditingGroupName(group.name);
          }}
          onChangeEditingGroupName={setEditingGroupName}
          onSaveGroupName={(group) => {
            setEditingGroupId(null);
            onRenameSaved(group, editingGroupName);
          }}
          onCancelEditingGroup={() => setEditingGroupId(null)}
          onOpenAddFeed={vi.fn()}
          onOpenDeleteGroup={vi.fn()}
          onOpenEditFeed={vi.fn()}
          onChangeMobileErrorTooltipFeedId={vi.fn()}
          t={t}
        />
      </div>
      {filterGroup && (
        <FilterDialog
          key={filterGroup.id}
          target={{ kind: "group", group: filterGroup }}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
        />
      )}
    </QueryClientProvider>
  );
}

describe("FeedsVirtualList", () => {
  it("bounds mounted feed rows and supports collapse and search/status filtering", () => {
    const bigGroup = makeGroup(2, "Big Group");
    const feeds = Array.from({ length: 120 }, (_, i) =>
      makeFeed(i + 1, 2, {
        suspended: i === 2,
        fetch_state: {
          ...makeFeed(i + 1, 2).fetch_state,
          last_error: i === 1 ? "HTTP 503" : undefined,
        },
      }),
    );

    const { container } = render(
      <VirtualListHarness groups={[{ group: bigGroup, feeds }]} />,
    );

    const mountedFeedRows = container.querySelectorAll(
      '[data-virtual-kind="feed"]',
    );
    expect(mountedFeedRows.length).toBeGreaterThan(0);
    expect(mountedFeedRows.length).toBeLessThanOrEqual(40);

    fireEvent.click(screen.getByRole("button", { name: "filter-error" }));
    expect(screen.getByText("Feed 2")).toBeTruthy();
    expect(screen.queryByText("Feed 1")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "filter-paused" }));
    expect(screen.getByText("Feed 3")).toBeTruthy();
    expect(screen.queryByText("Feed 2")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "filter-all" }));
    fireEvent.change(screen.getByLabelText("search"), {
      target: { value: "Feed 5" },
    });
    expect(screen.getByText("Feed 5")).toBeTruthy();
    expect(screen.queryByText("Feed 1")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Toggle group Big Group" }),
    );
    expect(
      container.querySelectorAll('[data-virtual-kind="feed"]').length,
    ).toBe(0);
  });

  it("handles inline group rename and reorder callbacks on virtualized rows", () => {
    const onMoveGroup = vi.fn();
    const onMoveFeed = vi.fn();
    const onRenameSaved = vi.fn();
    const g1 = makeGroup(1, "Default");
    const g2 = makeGroup(2, "News");

    render(
      <VirtualListHarness
        groups={[
          { group: g1, feeds: [makeFeed(1, 1), makeFeed(2, 1)] },
          { group: g2, feeds: [makeFeed(3, 2)] },
        ]}
        onMoveGroup={onMoveGroup}
        onMoveFeed={onMoveFeed}
        onRenameSaved={onRenameSaved}
      />,
    );

    const renameButtons = screen.getAllByRole("button", {
      name: "feeds.renameGroup",
    });
    fireEvent.click(renameButtons[1]);
    const input = screen.getByLabelText("group.add.placeholder");
    fireEvent.change(input, { target: { value: "Tech News" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRenameSaved).toHaveBeenCalledWith(g2, "Tech News");

    fireEvent.click(screen.getByRole("button", { name: "toggle-reorder" }));
    const moveDownButtons = screen.getAllByRole("button", {
      name: "feeds.reorder.moveDown",
    });
    fireEvent.click(moveDownButtons[0]);
    expect(onMoveGroup).toHaveBeenCalledWith(1, "down");

    fireEvent.click(moveDownButtons[1]);
    expect(onMoveFeed).toHaveBeenCalledWith(1, 1, "down");
  });

  it("keeps the lifted folder filter dialog open after scrolling its header out of view", () => {
    const g1 = makeGroup(2, "Scroll Group");
    const feeds = Array.from({ length: 120 }, (_, i) => makeFeed(i + 1, 2));

    const { container } = render(
      <VirtualListHarness groups={[{ group: g1, feeds }]} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Folder filter/i }),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();

    const viewport = container.querySelector(
      '[data-slot="scroll-area-viewport"]',
    ) as HTMLDivElement;
    Object.defineProperty(viewport, "scrollTop", {
      configurable: true,
      value: 5000,
    });
    fireEvent.scroll(viewport);

    expect(
      container.querySelector('[data-virtual-kind="group"]'),
    ).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
