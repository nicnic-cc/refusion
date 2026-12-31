import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  FeedGroupHeader,
  FeedRow,
  type FeedGroupReorder,
} from "@/components/feed/feed-group-card";
import type { MarkerHook } from "@/components/feed/webhook-coverage";
import type {
  Feed,
  FeedFilter,
  Group,
  GroupFilter,
  HiddenCounts,
} from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import type { Move } from "@/lib/reorder";
import { cn } from "@/lib/utils";

const EMPTY_HOOKS: MarkerHook[] = [];
const GROUP_GAP_PX = 8;

type VirtualRowItem =
  | {
      kind: "group";
      key: string;
      group: Group;
      groupIndex: number;
      groupCount: number;
      feedCount: number;
      isCollapsed: boolean;
      isStandalone: boolean;
      hasGapBefore: boolean;
    }
  | {
      kind: "feed";
      key: string;
      groupId: number;
      feed: Feed;
      feedIndex: number;
      feedCount: number;
      isLast: boolean;
    };

export interface VisibleFeedGroup {
  group: Group;
  feeds: Feed[];
}

export interface FeedsVirtualListProps {
  scrollRef: RefObject<HTMLDivElement | null>;
  visibleGroups: VisibleFeedGroup[];
  groupFiltersById: ReadonlyMap<number, GroupFilter>;
  feedFiltersById: ReadonlyMap<number, FeedFilter>;
  hiddenCountsById?: Record<string, HiddenCounts>;
  groupWebhooksById: ReadonlyMap<number, MarkerHook[]>;
  feedWebhooksById: ReadonlyMap<number, MarkerHook[]>;
  collapsedGroups: ReadonlySet<number>;
  editingGroupId: number | null;
  editingGroupName: string;
  isCompact: boolean;
  isMobile: boolean;
  mobileErrorTooltipFeedId: number | null;
  isReordering: boolean;
  onMoveGroup: (groupId: number, move: Move) => void;
  onMoveFeed: (groupId: number, feedId: number, move: Move) => void;
  onOpenGroupFilter: (groupId: number) => void;
  onOpenFilter: (feedId: number) => void;
  onToggleGroup: (groupId: number) => void;
  onStartEditingGroup: (group: Group) => void;
  onChangeEditingGroupName: (value: string) => void;
  onSaveGroupName: (group: Group) => void;
  onCancelEditingGroup: () => void;
  onOpenAddFeed: () => void;
  onOpenDeleteGroup: (group: Group) => void;
  onOpenEditFeed: (feed: Feed) => void;
  onChangeMobileErrorTooltipFeedId: Dispatch<SetStateAction<number | null>>;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

export function FeedsVirtualList({
  scrollRef,
  visibleGroups,
  groupFiltersById,
  feedFiltersById,
  hiddenCountsById,
  groupWebhooksById,
  feedWebhooksById,
  collapsedGroups,
  editingGroupId,
  editingGroupName,
  isCompact,
  isMobile,
  mobileErrorTooltipFeedId,
  isReordering,
  onMoveGroup,
  onMoveFeed,
  onOpenGroupFilter,
  onOpenFilter,
  onToggleGroup,
  onStartEditingGroup,
  onChangeEditingGroupName,
  onSaveGroupName,
  onCancelEditingGroup,
  onOpenAddFeed,
  onOpenDeleteGroup,
  onOpenEditFeed,
  onChangeMobileErrorTooltipFeedId,
  t,
}: FeedsVirtualListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  const rows = useMemo<VirtualRowItem[]>(() => {
    const items: VirtualRowItem[] = [];
    const groupCount = visibleGroups.length;

    for (let groupIndex = 0; groupIndex < groupCount; groupIndex++) {
      const { group, feeds } = visibleGroups[groupIndex];
      const isCollapsed = collapsedGroups.has(group.id);
      const isStandalone = isCollapsed || feeds.length === 0;

      items.push({
        kind: "group",
        key: `group:${group.id}`,
        group,
        groupIndex,
        groupCount,
        feedCount: feeds.length,
        isCollapsed,
        isStandalone,
        hasGapBefore: groupIndex > 0,
      });

      if (!isCollapsed) {
        const feedCount = feeds.length;
        for (let feedIndex = 0; feedIndex < feedCount; feedIndex++) {
          const feed = feeds[feedIndex];
          items.push({
            kind: "feed",
            key: `feed:${feed.id}`,
            groupId: group.id,
            feed,
            feedIndex,
            feedCount,
            isLast: feedIndex === feedCount - 1,
          });
        }
      }
    }

    return items;
  }, [visibleGroups, collapsedGroups]);

  useLayoutEffect(() => {
    const updateScrollMargin = () => {
      const next = listRef.current?.offsetTop ?? 0;
      setScrollMargin((prev) => (prev === next ? prev : next));
    };

    updateScrollMargin();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const parent = listRef.current?.parentElement;
    if (!parent) {
      return;
    }

    const observer = new ResizeObserver(updateScrollMargin);
    for (const child of Array.from(parent.children)) {
      if (child !== listRef.current) {
        observer.observe(child);
      }
    }
    return () => observer.disconnect();
  }, []);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => rows[index].key,
    estimateSize: (index) => {
      const item = rows[index];
      if (item.kind === "group") {
        const base =
          editingGroupId === item.group.id ? 48 : isMobile ? 64 : 44;
        return item.hasGapBefore ? base + GROUP_GAP_PX : base;
      }
      if (isMobile) return 64;
      return isCompact ? 55 : 56;
    },
    overscan: 5,
    scrollMargin,
    initialRect: { width: 1440, height: 900 },
  });

  const groupReorder = useMemo(() => {
    if (!isReordering) return undefined;
    return {
      groupIndex: 0,
      groupCount: visibleGroups.length,
      onMoveGroup: (group: Group, move: Move) => onMoveGroup(group.id, move),
    };
  }, [isReordering, visibleGroups.length, onMoveGroup]);

  return (
    <div
      ref={listRef}
      style={{
        height: virtualizer.getTotalSize(),
        position: "relative",
        width: "100%",
      }}
    >
      {virtualizer.getVirtualItems().map((virtualRow) => {
        const item = rows[virtualRow.index];
        const positionStyle = {
          position: "absolute" as const,
          top: 0,
          left: 0,
          width: "100%",
          transform: `translateY(${virtualRow.start - scrollMargin}px)`,
        };

        if (item.kind === "group") {
          const isEditing = editingGroupId === item.group.id;
          const reorder =
            isReordering && groupReorder
              ? {
                  groupIndex: item.groupIndex,
                  groupCount: item.groupCount,
                  onMoveGroup: groupReorder.onMoveGroup,
                }
              : undefined;

          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              data-virtual-kind="group"
              ref={virtualizer.measureElement}
              style={positionStyle}
              className={cn(item.hasGapBefore && "pt-2")}
            >
              <div
                className={cn(
                  "overflow-hidden",
                  item.isStandalone
                    ? "rounded-lg border"
                    : "rounded-t-lg border-x border-t",
                )}
              >
                <FeedGroupHeader
                  group={item.group}
                  groupFilter={groupFiltersById.get(item.group.id)}
                  groupWebhooks={
                    groupWebhooksById.get(item.group.id) ?? EMPTY_HOOKS
                  }
                  feedCount={item.feedCount}
                  isCollapsed={item.isCollapsed}
                  isStandalone={item.isStandalone}
                  isEditing={isEditing}
                  editingGroupName={editingGroupName}
                  isMobile={isMobile}
                  reorder={reorder}
                  onOpenGroupFilter={onOpenGroupFilter}
                  onToggleGroup={onToggleGroup}
                  onStartEditingGroup={onStartEditingGroup}
                  onChangeEditingGroupName={onChangeEditingGroupName}
                  onSaveGroupName={onSaveGroupName}
                  onCancelEditingGroup={onCancelEditingGroup}
                  onOpenAddFeed={onOpenAddFeed}
                  onOpenDeleteGroup={onOpenDeleteGroup}
                  t={t}
                />
              </div>
            </div>
          );
        }

        const feedReorder: FeedGroupReorder | undefined = isReordering
          ? {
              groupIndex: 0,
              groupCount: visibleGroups.length,
              onMoveGroup: (group, move) => onMoveGroup(group.id, move),
              onMoveFeed: (feed, move) =>
                onMoveFeed(item.groupId, feed.id, move),
            }
          : undefined;

        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            data-virtual-kind="feed"
            ref={virtualizer.measureElement}
            style={positionStyle}
          >
            <div
              className={cn(
                "overflow-hidden border-x",
                item.isLast && "rounded-b-lg border-b",
              )}
            >
              <FeedRow
                feed={item.feed}
                filter={feedFiltersById.get(item.feed.id)}
                counts={hiddenCountsById?.[item.feed.id]}
                webhooks={feedWebhooksById.get(item.feed.id) ?? EMPTY_HOOKS}
                isCompact={isCompact}
                isMobile={isMobile}
                isLast={item.isLast}
                errorTooltipOpen={mobileErrorTooltipFeedId === item.feed.id}
                index={item.feedIndex}
                count={item.feedCount}
                reorder={feedReorder}
                onOpenFilter={onOpenFilter}
                onOpenEditFeed={onOpenEditFeed}
                onChangeMobileErrorTooltipFeedId={
                  onChangeMobileErrorTooltipFeedId
                }
                t={t}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
