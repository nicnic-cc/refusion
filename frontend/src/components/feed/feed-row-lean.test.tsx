// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { Feed, Group } from "@/lib/api";
import { FeedGroupCard } from "./feed-group-card";

const group: Group = { id: 2, name: "Tech", created_at: 0, updated_at: 0 };

const feed: Feed = {
  id: 10,
  group_id: 2,
  name: "Example Feed",
  link: "https://example.com/feed.xml",
  site_url: "https://example.com",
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
  unread_count: 5,
  item_count: 42,
};

const t = (key: string, params?: Record<string, string | number>) => {
  if (key === "feeds.itemCount") return `${params?.count} items`;
  return key;
};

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

afterEach(cleanup);

function renderCard(isCompact: boolean, qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <FeedGroupCard
        group={group}
        groupWebhooks={[]}
        onOpenGroupFilter={vi.fn()}
        onOpenFilter={vi.fn()}
        feedFiltersById={new Map()}
        hiddenCountsById={{ 10: { global: 0, group: 0, feed: 2 } }}
        feedWebhooksById={new Map()}
        groupFeeds={[feed]}
        isCollapsed={false}
        isEditing={false}
        editingGroupName=""
        isCompact={isCompact}
        isMobile={false}
        mobileErrorTooltipFeedId={null}
        onToggleGroup={vi.fn()}
        onStartEditingGroup={vi.fn()}
        onChangeEditingGroupName={vi.fn()}
        onSaveGroupName={vi.fn()}
        onCancelEditingGroup={vi.fn()}
        onOpenAddFeed={vi.fn()}
        onOpenDeleteGroup={vi.fn()}
        onOpenEditFeed={vi.fn()}
        onChangeMobileErrorTooltipFeedId={vi.fn()}
        t={t}
      />
    </QueryClientProvider>,
  );
}

describe("FeedGroupCard lean rendering", () => {
  it("mounts only the compact metadata branch below 40rem", () => {
    const qc = new QueryClient();
    renderCard(true, qc);

    expect(screen.getAllByText("42")).toHaveLength(1);
    expect(screen.queryByText("example.com")).toBeNull();
  });

  it("mounts only the wide metadata branch at or above 40rem", () => {
    const qc = new QueryClient();
    renderCard(false, qc);

    expect(screen.getAllByText("42")).toHaveLength(1);
    expect(screen.getByText("example.com")).toBeTruthy();
  });

  it("creates zero TanStack Query observers for group and feed rows", () => {
    const qc = new QueryClient();
    renderCard(false, qc);

    const observers = qc
      .getQueryCache()
      .getAll()
      .reduce((sum, q) => sum + q.getObserversCount(), 0);
    expect(observers).toBe(0);
  });
});
