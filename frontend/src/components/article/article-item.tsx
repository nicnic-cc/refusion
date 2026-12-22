import { memo, useEffect, useRef } from "react";
import { useStableCallback } from "@/hooks/use-stable-callback";
import { useSearch } from "@tanstack/react-router";
import { Circle, Star, ExternalLink } from "lucide-react";
import { TooltipButton } from "@/components/common/tooltip-button";
import { useI18n } from "@/lib/i18n";
import { cn, formatListDate } from "@/lib/utils";
import type { Item } from "@/lib/api";
import { FeedFavicon } from "@/components/feed/feed-favicon";
import { articleOpenLink } from "@/lib/article-link";
import { toSafeExternalUrl } from "@/lib/safe-url";
import { parseArticleIdParam } from "@/lib/route-params";
import { useNavHighlightStore } from "@/store/nav-highlight";
import { FilteredTag } from "./filtered-tag";

// Actions sit in the meta row: the unread dot shows at full strength, the read
// circle dimmed. Star and open-link appear on hover/focus in the date's cell,
// so the date is hidden then and the row never changes width.
const rowAction = "opacity-60 group-hover:opacity-100 group-focus-within:opacity-100";
const hoverAction = "invisible group-hover:visible group-focus-within:visible";
const hoverSwap = "group-hover:invisible group-focus-within:invisible";
const mutedIcon = "text-muted-foreground group-hover/button:text-foreground";

const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

const ReadToggle = memo(function ReadToggle({
  unread,
  canToggleRead,
  onClick,
}: {
  unread: boolean;
  canToggleRead: boolean;
  onClick: (e: React.MouseEvent) => void;
}) {
  const { t } = useI18n();
  return (
    <TooltipButton
      variant="ghost"
      size="icon-xs"
      label={
        unread ? t("article.action.markRead") : t("article.action.markUnread")
      }
      onClick={onClick}
      disabled={!canToggleRead}
      className={cn("max-md:size-9", !unread && rowAction)}
    >
      <Circle className={unread ? "fill-primary text-primary" : mutedIcon} />
    </TooltipButton>
  );
});

const StarToggle = memo(function StarToggle({
  isStarred,
  onClick,
}: {
  isStarred: boolean;
  onClick: (e: React.MouseEvent) => void;
}) {
  const { t } = useI18n();
  return (
    <TooltipButton
      variant="ghost"
      size="icon-xs"
      label={isStarred ? t("article.action.unstar") : t("article.action.star")}
      onClick={onClick}
      className="max-md:[@media(hover:none)]:hidden"
    >
      <Star
        className={isStarred ? "fill-amber-500 text-amber-500" : mutedIcon}
      />
    </TooltipButton>
  );
});

const OpenLink = memo(function OpenLink({ href }: { href: string | undefined }) {
  const { t } = useI18n();
  return (
    <TooltipButton
      variant="ghost"
      size="icon-xs"
      label={t("article.action.openInBrowser")}
      href={href}
      disabled={!href}
      onClick={stopPropagation}
      className="max-md:[@media(hover:none)]:hidden"
    >
      <ExternalLink className={mutedIcon} />
    </TooltipButton>
  );
});

interface ArticleItemProps {
  article: Item;
  isSelected: boolean;
  onSelectArticle: (articleId: number | null) => void;
  onToggleRead: (article: Item) => Promise<void>;
  onToggleStar: (article: Item) => Promise<void>;
  canToggleRead: boolean;
  isStarred: boolean;
  feedName: string;
  feedFaviconUrl: string | null;
  openPermalink?: boolean;
  // Arrived with the last reload: plays the fade-out tint once.
  isFresh?: boolean;
}

export const ArticleItem = memo(function ArticleItem({
  article,
  isSelected,
  onSelectArticle,
  onToggleRead,
  onToggleStar,
  canToggleRead,
  isStarred,
  feedName,
  feedFaviconUrl,
  openPermalink = false,
  isFresh,
}: ArticleItemProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isSelected) rootRef.current?.scrollIntoView({ block: "nearest" });
  }, [isSelected]);
  const safeArticleLink = toSafeExternalUrl(
    articleOpenLink(article, openPermalink),
  );

  // Stable identities, so a row whose only change is unread re-renders just
  // the read toggle: the star and open-link buttons keep their props and skip.
  const handleToggleRead = useStableCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canToggleRead) return;

    try {
      await onToggleRead(article);
    } catch (error) {
      console.error("Failed to toggle read status:", error);
    }
  });

  const handleToggleStar = useStableCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await onToggleStar(article);
    } catch (error) {
      console.error("Failed to toggle star:", error);
    }
  });

  return (
    <div
      ref={rootRef}
      data-article-id={article.id}
      role="button"
      tabIndex={0}
      onClick={() => onSelectArticle(article.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelectArticle(article.id);
        }
      }}
      className={cn(
        "group flex w-full cursor-pointer items-start gap-4 border-b px-4 py-4 sm:px-6 text-left transition-colors hover:bg-accent/50",
        isSelected && "bg-accent",
        isFresh && "fresh-row",
        article.filtered && "opacity-50",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2 text-xs">
          <FeedFavicon src={feedFaviconUrl} className="h-3.5 w-3.5 rounded-sm" />
          <span
            className={cn(
              "min-w-0 flex-1 truncate font-medium",
              article.unread ? "text-foreground/80" : "text-muted-foreground",
            )}
          >
            {feedName}
          </span>
          {article.filtered && <FilteredTag article={article} />}
          {isStarred && (
            <Star
              aria-hidden
              className={cn("size-3 shrink-0 fill-amber-500 text-amber-500", hoverSwap)}
            />
          )}
          {/* Date and hover actions share one cell, so the actions take no row width at rest. */}
          <div className="-my-1 grid shrink-0 items-center justify-items-end">
            <span
              className={cn(
                "col-start-1 row-start-1 text-muted-foreground tabular-nums",
                hoverSwap,
              )}
            >
              {formatListDate(article.pub_date)}
            </span>
            {/* transition-all on the buttons would fade `visibility` too, leaving the icons
                over the returning date; -mr-1.5 lines the last glyph up with the date's right edge. */}
            <div
              className={cn(
                "col-start-1 row-start-1 -mr-1.5 flex [&_a]:transition-none [&_button]:transition-none",
                hoverAction,
              )}
            >
              <StarToggle isStarred={isStarred} onClick={handleToggleStar} />
              <OpenLink href={safeArticleLink ?? undefined} />
            </div>
          </div>
          <div className="-my-1 flex shrink-0 items-center max-md:-my-2.5">
            <ReadToggle
              unread={article.unread}
              canToggleRead={canToggleRead}
              onClick={handleToggleRead}
            />
          </div>
        </div>
        <h3
          className={cn(
            "line-clamp-3 text-[15px] leading-snug font-medium",
            article.unread ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {article.title}
        </h3>
      </div>
    </div>
  );
});

// Reads its own selection from the URL, so the list need not pass the selected
// id down: a j press re-renders only the rows whose answer flips, not all of them.
// While a key is held the highlight store wins over the URL (which still shows
// the article the first press opened). Its answer is "on" for the highlighted
// row, "off" for the URL's row, and "url" for every other row, so starting or
// ending a hold re-renders only those rows.
export const ArticleRow = memo(function ArticleRow(
  props: Omit<ArticleItemProps, "isSelected">,
) {
  const id = props.article.id;
  const isUrlSelected = useSearch({
    strict: false,
    select: (s) =>
      parseArticleIdParam((s as Record<string, unknown>).article) === id,
  });
  const highlight = useNavHighlightStore((s) =>
    s.id === id ? "on" : isUrlSelected && s.id !== null ? "off" : "url",
  );
  const isSelected = highlight === "on" || (highlight === "url" && isUrlSelected);
  return <ArticleItem {...props} isSelected={isSelected} />;
});
