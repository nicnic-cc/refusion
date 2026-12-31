import { memo } from "react";
import { Eye, Filter, Folder, Globe } from "lucide-react";
import { WithTooltip } from "@/components/common/with-tooltip";
import type {
  FeedFilter,
  FilterAction,
  GroupFilter,
  HiddenCounts,
} from "@/lib/api";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// The tooltip is the only place the row says a filter is off, besides the
// dimmed icon, because the switch itself lives in the dialog.
export function filterTooltipKey(
  scope: "feedFilter" | "groupFilter" | "globalFilter",
  filter?: { enabled: boolean },
): TranslationKey {
  if (!filter) return `${scope}.tooltip.add`;
  return filter.enabled ? `${scope}.tooltip.edit` : `${scope}.tooltip.editOff`;
}

interface FilterControlProps {
  filter?: { action: FilterAction; enabled: boolean };
  tooltip: string;
  ariaLabel: string;
  onOpen: () => void;
  className?: string;
}

// The button shared by feed rows and folder cards. It shows only
// what is set here; what the filters hide is in FeedArticleCounts.
function FilterControl({
  filter,
  tooltip,
  ariaLabel,
  onOpen,
  className,
}: FilterControlProps) {
  // No Remove or Keep label: the icon's strength says whether a filter is
  // on, like the webhook icon beside it, and the dialog says what it does.
  const dim = !filter || !filter.enabled;

  return (
    <div className={cn("flex items-center gap-1.5 max-md:gap-0", className)}>
      <WithTooltip
        label={tooltip}
        render={
          <button
            type="button"
            onClick={onOpen}
            className={cn(
              "flex items-center gap-1 rounded p-1 text-xs hover:bg-accent max-md:min-h-11 max-md:min-w-11 max-md:justify-center",
              dim ? "text-muted-foreground/70" : "text-foreground",
            )}
            aria-label={ariaLabel}
          />
        }
      >
        <Filter className="h-3.5 w-3.5 shrink-0" />
      </WithTooltip>
    </div>
  );
}

// Articles shown in a feed row (eye icon), then an icon and count per filter that hides
// articles in it, broadest first. Each count's tooltip names its filter.
export const FeedArticleCounts = memo(function FeedArticleCounts({
  shown,
  counts,
}: {
  shown: number;
  counts?: HiddenCounts;
}) {
  const { t } = useI18n();
  const sources = counts
    ? [
        { count: counts.global, label: t("article.filteredTag.global"), Icon: Globe },
        { count: counts.group, label: t("article.filteredTag.group"), Icon: Folder },
        { count: counts.feed, label: t("feedFilter.hiddenBy.feed"), Icon: Filter },
      ].filter((source) => source.count > 0)
    : [];
  if (sources.length === 0) return <>{t("feeds.itemCount", { count: shown })}</>;

  return (
    <>
      <WithTooltip
        label={t("feeds.shownCount", { count: shown })}
        render={<span className="inline-flex items-center gap-1 align-bottom" />}
      >
        <Eye className="h-3 w-3 shrink-0" aria-hidden />
        {shown}
      </WithTooltip>
      <span className="mx-1.5">·</span>
      <span className="inline-flex items-center gap-2 align-bottom">
        {sources.map(({ count, label, Icon }) => (
          <WithTooltip
            key={label}
            label={`${label} · ${t("feedFilter.button.hidden", { count })}`}
            render={<span className="inline-flex items-center gap-1" />}
          >
            <Icon className="h-3 w-3 shrink-0" aria-hidden />
            {count}
          </WithTooltip>
        ))}
      </span>
    </>
  );
});

interface FeedFilterControlProps {
  feedId: number;
  filter?: FeedFilter;
  onOpen: (feedId: number) => void;
  className?: string;
}

// The page owns the dialog and passes the looked-up filter, so rows create no
// query observers of their own.
export const FeedFilterControl = memo(function FeedFilterControl({
  feedId,
  filter,
  onOpen,
  className,
}: FeedFilterControlProps) {
  const { t } = useI18n();

  return (
    <FilterControl
      filter={filter}
      tooltip={t(filterTooltipKey("feedFilter", filter))}
      ariaLabel={t("feedFilter.title")}
      onOpen={() => onOpen(feedId)}
      className={className}
    />
  );
});

// The page owns the folder filter dialog so virtualized rows never unmount it.
export const GroupFilterControl = memo(function GroupFilterControl({
  groupId,
  filter,
  onOpen,
  className,
}: {
  groupId: number;
  filter?: GroupFilter;
  onOpen: (groupId: number) => void;
  className?: string;
}) {
  const { t } = useI18n();

  return (
    <FilterControl
      filter={filter}
      tooltip={t(filterTooltipKey("groupFilter", filter))}
      ariaLabel={t("groupFilter.title")}
      onOpen={() => onOpen(groupId)}
      className={className}
    />
  );
});
