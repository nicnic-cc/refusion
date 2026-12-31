// @vitest-environment jsdom
import { useRef, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Feed, Group } from "@/lib/api";
import { FeedsVirtualList, type VisibleFeedGroup } from "./feeds-virtual-list";

const t = (key: string) => key;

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
});

afterEach(cleanup);

function RenameVirtualHarness({
  groups,
  onRenameSaved,
}: {
  groups: VisibleFeedGroup[];
  onRenameSaved: (group: Group, name: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [editingGroupName, setEditingGroupName] = useState("");

  return (
    <div>
      <input aria-label="outside-input" />
      <div
        ref={scrollRef}
        data-slot="scroll-area-viewport"
        style={{ height: 900, overflowY: "auto" }}
      >
        <FeedsVirtualList
          scrollRef={scrollRef}
          visibleGroups={groups}
          groupFiltersById={new Map()}
          feedFiltersById={new Map()}
          groupWebhooksById={new Map()}
          feedWebhooksById={new Map()}
          collapsedGroups={new Set()}
          editingGroupId={editingGroupId}
          editingGroupName={editingGroupName}
          isCompact={false}
          isMobile={false}
          mobileErrorTooltipFeedId={null}
          isReordering={false}
          onMoveGroup={vi.fn()}
          onMoveFeed={vi.fn()}
          onOpenGroupFilter={vi.fn()}
          onOpenFilter={vi.fn()}
          onToggleGroup={vi.fn()}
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
    </div>
  );
}

describe("FeedsVirtualList inline group rename unmount", () => {
  // Scrolling an active desktop group rename input past overscan should save
  // the rename and must not steal focus back from another input on scroll back.
  it("commits rename on scroll unmount and does not steal focus when scrolling back", () => {
    const group = makeGroup(2, "News");
    const feeds = Array.from({ length: 120 }, (_, i) => makeFeed(i + 1, 2));
    const onRenameSaved = vi.fn();

    const { container } = render(
      <RenameVirtualHarness
        groups={[{ group, feeds }]}
        onRenameSaved={onRenameSaved}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "feeds.renameGroup" }));
    const renameInput = screen.getByLabelText("group.add.placeholder");
    fireEvent.change(renameInput, { target: { value: "Tech News" } });

    const viewport = container.querySelector(
      '[data-slot="scroll-area-viewport"]',
    ) as HTMLDivElement;
    Object.defineProperty(viewport, "scrollTop", {
      configurable: true,
      value: 5000,
    });
    fireEvent.scroll(viewport);

    expect(container.querySelector('[data-virtual-kind="group"]')).toBeNull();
    expect(onRenameSaved).toHaveBeenCalledWith(group, "Tech News");

    const outsideInput = screen.getByLabelText("outside-input");
    outsideInput.focus();
    expect(document.activeElement).toBe(outsideInput);

    Object.defineProperty(viewport, "scrollTop", {
      configurable: true,
      value: 0,
    });
    fireEvent.scroll(viewport);

    expect(document.activeElement).toBe(outsideInput);
  });

  // Control: pressing Enter while the rename input is in view saves the new name.
  it("control: pressing Enter commits the rename while mounted", () => {
    const group = makeGroup(2, "News");
    const onRenameSaved = vi.fn();

    render(
      <RenameVirtualHarness
        groups={[{ group, feeds: [makeFeed(1, 2)] }]}
        onRenameSaved={onRenameSaved}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "feeds.renameGroup" }));
    const renameInput = screen.getByLabelText("group.add.placeholder");
    fireEvent.change(renameInput, { target: { value: "Tech News" } });
    fireEvent.keyDown(renameInput, { key: "Enter" });

    expect(onRenameSaved).toHaveBeenCalledWith(group, "Tech News");
  });
});
