import { AlertCircle, ChevronDown, ChevronRight, Folder, Pause, Pencil, Plus, Trash2 } from "lucide-react";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { WithTooltip } from "@/components/common/with-tooltip";
import { FeedFavicon } from "@/components/feed/feed-favicon";
import {
  FeedArticleCounts,
  FeedFilterControl,
  GroupFilterControl,
} from "@/components/feed/feed-filter-control";
import {
  FeedWebhookMarker,
  GroupWebhookMarker,
  type MarkerHook,
} from "@/components/feed/webhook-coverage";
import { ReorderControls } from "@/components/feed/reorder-controls";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { getFaviconUrl } from "@/lib/api/favicon";
import { getFeedErrorPreview } from "@/lib/feed-error";
import { DEFAULT_GROUP_ID } from "@/lib/groups";
import type { TranslationKey } from "@/lib/i18n";
import type { Move } from "@/lib/reorder";
import { cn, formatDate } from "@/lib/utils";
import type {
  Feed,
  FeedFilter,
  Group,
  GroupFilter,
  HiddenCounts,
} from "@/lib/api";

const EMPTY_HOOKS: MarkerHook[] = [];

export interface FeedGroupReorder {
  groupIndex: number;
  groupCount: number;
  onMoveGroup: (group: Group, move: Move) => void;
  onMoveFeed: (feed: Feed, move: Move) => void;
}

interface FeedGroupCardProps {
  group: Group;
  groupFilter?: GroupFilter;
  groupWebhooks: MarkerHook[];
  onOpenGroupFilter: (groupId: number) => void;
  onOpenFilter: (feedId: number) => void;
  feedFiltersById: ReadonlyMap<number, FeedFilter>;
  hiddenCountsById?: Record<string, HiddenCounts>;
  feedWebhooksById: ReadonlyMap<number, MarkerHook[]>;
  reorder?: FeedGroupReorder;
  groupFeeds: Feed[];
  isCollapsed: boolean;
  isEditing: boolean;
  editingGroupName: string;
  isCompact: boolean;
  isMobile: boolean;
  mobileErrorTooltipFeedId: number | null;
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

function getDomain(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function formatLastChecked(feed: Feed, t: FeedGroupCardProps["t"]) {
  return feed.fetch_state.last_checked_at > 0
    ? formatDate(feed.fetch_state.last_checked_at)
    : t("common.unknown");
}

export interface FeedRowProps {
  feed: Feed;
  filter?: FeedFilter;
  counts?: HiddenCounts;
  webhooks: MarkerHook[];
  isCompact: boolean;
  isMobile: boolean;
  isLast: boolean;
  errorTooltipOpen: boolean;
  index: number;
  count: number;
  reorder?: FeedGroupReorder;
  onOpenFilter: (feedId: number) => void;
  onOpenEditFeed: (feed: Feed) => void;
  onChangeMobileErrorTooltipFeedId: Dispatch<SetStateAction<number | null>>;
  t: FeedGroupCardProps["t"];
}

export const FeedRow = memo(function FeedRow({
  feed,
  filter,
  counts,
  webhooks,
  isCompact,
  isMobile,
  isLast,
  errorTooltipOpen,
  index,
  count,
  reorder,
  onOpenFilter,
  onOpenEditFeed,
  onChangeMobileErrorTooltipFeedId,
  t,
}: FeedRowProps) {
  const lastChecked = formatLastChecked(feed, t);

  return (
    <div
      className={cn(
        "flex items-center justify-between py-2.5 px-3.5 transition-colors hover:bg-accent/30",
        !isLast && "border-b border-border/50",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <FeedFavicon
          src={getFaviconUrl(feed.link, feed.site_url)}
          className="h-5 w-5"
        />
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium">{feed.name}</p>
          {isCompact ? (
            // Compact: the meta span on the right is not mounted, so its text takes the domain's line. The time truncates, the counts never do.
            <p className="flex whitespace-nowrap text-[11px] text-muted-foreground">
              <span className="shrink-0">
                <FeedArticleCounts shown={feed.item_count} counts={counts} />
              </span>
              <span className="mx-1.5 shrink-0">·</span>
              <span className="truncate">{lastChecked}</span>
            </p>
          ) : (
            <p className="truncate text-[11px] text-muted-foreground">
              {getDomain(feed.link)}
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 max-sm:gap-0 sm:gap-2.5">
        {feed.fetch_state.last_error && (
          <Tooltip
            open={isMobile ? errorTooltipOpen : undefined}
            onOpenChange={(open) => {
              if (!isMobile || open) return;
              onChangeMobileErrorTooltipFeedId((current) =>
                current === feed.id ? null : current,
              );
            }}
          >
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={t("feeds.status.error")}
                  onClick={() => {
                    if (!isMobile) return;
                    onChangeMobileErrorTooltipFeedId((current) =>
                      current === feed.id ? null : feed.id,
                    );
                  }}
                  className="flex items-center gap-1 rounded-sm text-xs text-destructive max-md:min-h-11 max-md:min-w-11 max-md:justify-center"
                />
              }
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {!isCompact && (
                <span className="max-w-56 truncate font-medium">
                  {getFeedErrorPreview(feed.fetch_state.last_error)}
                </span>
              )}
            </TooltipTrigger>
            <TooltipContent
              side="top"
              className="max-w-sm whitespace-normal break-words"
            >
              {feed.fetch_state.last_error.trim()}
            </TooltipContent>
          </Tooltip>
        )}
        {feed.suspended && (
          <Pause className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )}
        {!isCompact && (
          <span className="text-xs text-muted-foreground">
            <FeedArticleCounts shown={feed.item_count} counts={counts} />
            <span className="mx-1.5">·</span>
            {lastChecked}
          </span>
        )}
        {!reorder && (
          <>
            <FeedWebhookMarker feedId={feed.id} hooks={webhooks} />
            <FeedFilterControl
              feedId={feed.id}
              filter={filter}
              onOpen={onOpenFilter}
            />
            <WithTooltip
              label={t("feeds.tooltip.editFeed")}
              render={
                <button
                  type="button"
                  onClick={() => onOpenEditFeed(feed)}
                  className="rounded p-1 hover:bg-accent max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center"
                  aria-label={t("feed.edit.title")}
                />
              }
            >
              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
            </WithTooltip>
          </>
        )}
        {reorder && (
          <ReorderControls
            index={index}
            count={count}
            onMove={(move) => reorder.onMoveFeed(feed, move)}
            t={t}
          />
        )}
      </div>
    </div>
  );
});

export interface FeedGroupHeaderProps {
  group: Group;
  groupFilter?: GroupFilter;
  groupWebhooks: MarkerHook[];
  feedCount: number;
  isCollapsed: boolean;
  isStandalone: boolean;
  isEditing: boolean;
  editingGroupName: string;
  isMobile: boolean;
  reorder?: Pick<FeedGroupReorder, "groupIndex" | "groupCount" | "onMoveGroup">;
  onOpenGroupFilter: (groupId: number) => void;
  onToggleGroup: (groupId: number) => void;
  onStartEditingGroup: (group: Group) => void;
  onChangeEditingGroupName: (value: string) => void;
  onSaveGroupName: (group: Group) => void;
  onCancelEditingGroup: () => void;
  onOpenAddFeed: () => void;
  onOpenDeleteGroup: (group: Group) => void;
  t: FeedGroupCardProps["t"];
}

export const FeedGroupHeader = memo(function FeedGroupHeader({
  group,
  groupFilter,
  groupWebhooks,
  feedCount,
  isCollapsed,
  isStandalone,
  isEditing,
  editingGroupName,
  isMobile,
  reorder,
  onOpenGroupFilter,
  onToggleGroup,
  onStartEditingGroup,
  onChangeEditingGroupName,
  onSaveGroupName,
  onCancelEditingGroup,
  onOpenAddFeed,
  onOpenDeleteGroup,
  t,
}: FeedGroupHeaderProps) {
  // The virtualizer unmounts rows past its overscan without firing blur, so
  // the cleanup commits a still-active rename. The snapshot updates after
  // commit so abandoned renders cannot leak into it, and Enter, Escape and
  // blur consume the pending save synchronously so a same-batch unmount
  // cannot save twice or save after a cancel.
  const rename = useRef({ isEditing, group, onSaveGroupName, settled: false });

  useLayoutEffect(() => {
    const snapshot = rename.current;
    snapshot.isEditing = isEditing;
    snapshot.group = group;
    snapshot.onSaveGroupName = onSaveGroupName;
    // Re-arm so a later editing session on this row can still commit.
    if (isEditing) snapshot.settled = false;
  });

  const consumePendingRename = () => {
    rename.current.settled = true;
  };

  useEffect(() => {
    return () => {
      const snapshot = rename.current;
      if (snapshot.isEditing && !snapshot.settled) {
        snapshot.onSaveGroupName(snapshot.group);
      }
    };
  }, []);

  return (
    <div
      className={cn(
        "group/header flex items-center justify-between bg-muted/50 px-3.5 py-2.5",
        isStandalone ? "rounded-lg" : "rounded-t-lg",
      )}
    >
      {isEditing ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {isCollapsed ? (
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
          <Folder
            className={cn(
              "h-4 w-4",
              isCollapsed && "text-muted-foreground",
            )}
          />
          <Input
            value={editingGroupName}
            onChange={(e) => onChangeEditingGroupName(e.target.value)}
            onBlur={() => {
              consumePendingRename();
              onSaveGroupName(group);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                consumePendingRename();
                onSaveGroupName(group);
              }
              if (e.key === "Escape") {
                consumePendingRename();
                onCancelEditingGroup();
              }
            }}
            className="h-7 w-40 px-2 text-sm"
            aria-label={t("group.add.placeholder")}
            autoComplete="off"
            data-1p-ignore
            autoFocus={!isMobile}
          />
          <span
            className={cn(
              "rounded-full bg-muted px-2 py-0.5 text-[11px]",
              isCollapsed
                ? "font-medium text-muted-foreground"
                : "font-semibold text-muted-foreground",
            )}
          >
            {feedCount}
          </span>
        </div>
      ) : (
        <WithTooltip
          label={t(
            isCollapsed ? "feeds.tooltip.expand" : "feeds.tooltip.collapse",
          )}
          render={
            <button
              type="button"
              onClick={() => onToggleGroup(group.id)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left max-md:min-h-11"
              aria-expanded={!isCollapsed}
              aria-label={`Toggle group ${group.name}`}
            />
          }
        >
          {isCollapsed ? (
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
          <Folder
            className={cn(
              "h-4 w-4",
              isCollapsed && "text-muted-foreground",
            )}
          />
          <span
            className={cn(
              "text-sm",
              isCollapsed ? "font-medium" : "font-semibold",
            )}
          >
            {group.name}
          </span>
          <span
            className={cn(
              "rounded-full bg-muted px-2 py-0.5 text-[11px]",
              isCollapsed
                ? "font-medium text-muted-foreground"
                : "font-semibold text-muted-foreground",
            )}
          >
            {feedCount}
          </span>
        </WithTooltip>
      )}
      {reorder && (
        <ReorderControls
          index={reorder.groupIndex}
          count={reorder.groupCount}
          onMove={(move) => reorder.onMoveGroup(group, move)}
          t={t}
        />
      )}
      {!reorder && !isEditing && (
        <>
          <GroupWebhookMarker groupId={group.id} hooks={groupWebhooks} />
          <GroupFilterControl
            groupId={group.id}
            filter={groupFilter}
            onOpen={onOpenGroupFilter}
            className="mr-1"
          />
        </>
      )}
      {!reorder && (
        <div className="flex items-center gap-1 max-md:gap-0">
          <WithTooltip
            label={t("feeds.tooltip.addFeed")}
            render={
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenAddFeed();
                }}
                className="rounded p-1 hover:bg-accent max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center"
                aria-label={t("feed.add.button")}
              />
            }
          >
            <Plus className="h-3.5 w-3.5 text-muted-foreground" />
          </WithTooltip>
          <WithTooltip
            label={t("feeds.renameGroup")}
            render={
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onStartEditingGroup(group);
                }}
                className="rounded p-1 hover:bg-accent max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center"
                aria-label={t("feeds.renameGroup")}
              />
            }
          >
            <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
          </WithTooltip>
          {group.id !== DEFAULT_GROUP_ID && (
            <WithTooltip
              label={t("feeds.deleteGroup.title")}
              render={
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDeleteGroup(group);
                  }}
                  className="rounded p-1 hover:bg-accent max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center"
                  aria-label={t("feeds.deleteGroup.title")}
                />
              }
            >
              <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
            </WithTooltip>
          )}
        </div>
      )}
    </div>
  );
});

export const FeedGroupCard = memo(function FeedGroupCard({
  group,
  groupFilter,
  groupWebhooks,
  onOpenGroupFilter,
  onOpenFilter,
  feedFiltersById,
  hiddenCountsById,
  feedWebhooksById,
  reorder,
  groupFeeds,
  isCollapsed,
  isEditing,
  editingGroupName,
  isCompact,
  isMobile,
  mobileErrorTooltipFeedId,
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
}: FeedGroupCardProps) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <FeedGroupHeader
        group={group}
        groupFilter={groupFilter}
        groupWebhooks={groupWebhooks}
        feedCount={groupFeeds.length}
        isCollapsed={isCollapsed}
        isStandalone={isCollapsed || groupFeeds.length === 0}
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

      {!isCollapsed && groupFeeds.length > 0 && (
        <div>
          {groupFeeds.map((feed, index) => (
            <FeedRow
              key={feed.id}
              feed={feed}
              filter={feedFiltersById.get(feed.id)}
              counts={hiddenCountsById?.[feed.id]}
              webhooks={feedWebhooksById.get(feed.id) ?? EMPTY_HOOKS}
              isCompact={isCompact}
              isMobile={isMobile}
              isLast={index === groupFeeds.length - 1}
              errorTooltipOpen={mobileErrorTooltipFeedId === feed.id}
              index={index}
              count={groupFeeds.length}
              reorder={reorder}
              onOpenFilter={onOpenFilter}
              onOpenEditFeed={onOpenEditFeed}
              onChangeMobileErrorTooltipFeedId={onChangeMobileErrorTooltipFeedId}
              t={t}
            />
          ))}
        </div>
      )}
    </div>
  );
});
