import { useState } from "react";
import { ChevronRight, Folder, Search } from "lucide-react";
import { FeedFavicon } from "@/components/feed/feed-favicon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Feed, Group, WebhookScope } from "@/lib/api";
import { getFaviconUrl } from "@/lib/api/favicon";
import { getSidebarGroups } from "@/lib/groups";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useFeedLookup, useFeedsByGroup } from "@/queries/feeds";
import { useGroups } from "@/queries/groups";

const NO_FEEDS: Feed[] = [];

// Pills past this many collapse into "+ N more folders", so the summary
// stays within about two lines.
const SUMMARY_FOLDERS = 6;

// The sidebar's folders, plus any folder the scope names that the sidebar
// hides: the empty default folder. Hidden, it was still saved with no way
// to see or remove it.
function scopeGroups(groups: Group[], feeds: Feed[], groupIds: Set<number>) {
  const sidebar = new Set(getSidebarGroups(groups, feeds).map((g) => g.id));
  return groups.filter((g) => sidebar.has(g.id) || groupIds.has(g.id));
}

// Feeds the scope covers, for the "Feeds covered" count beside the field label.
export function useScopeTotal(scopeAll: boolean, scopes: WebhookScope[]) {
  const { feeds } = useFeedLookup();
  if (scopeAll) return feeds.length;
  const groupIds = new Set(scopes.flatMap((s) => s.group_id ?? []));
  const feedIds = new Set(scopes.flatMap((s) => s.feed_id ?? []));
  return feeds.filter((f) => groupIds.has(f.group_id) || feedIds.has(f.id)).length;
}

// One pill per folder holding picks, in sidebar order.
function useScopePills(scopes: WebhookScope[]) {
  const { t } = useI18n();
  const { data: groups = [] } = useGroups();
  const { feeds } = useFeedLookup();
  const feedsByGroup = useFeedsByGroup();
  const groupIds = new Set(scopes.flatMap((s) => s.group_id ?? []));
  const feedIds = new Set(scopes.flatMap((s) => s.feed_id ?? []));
  return scopeGroups(groups, feeds, groupIds).flatMap((g) => {
    const all = feedsByGroup[g.id] ?? NO_FEEDS;
    if (groupIds.has(g.id)) {
      return [{ id: g.id, folder: g.name, detail: t("webhooks.scope.pillAll") }];
    }
    const picked = all.filter((f) => feedIds.has(f.id));
    if (picked.length === 0) return [];
    // One pick reads better by name than as "1 of 2".
    const detail =
      picked.length === 1
        ? picked[0].name
        : t("webhooks.scope.someOf", { picked: picked.length, count: all.length });
    return [{ id: g.id, folder: g.name, detail }];
  });
}

// The pills as one line of text, for the editor's folded Feeds header.
export function useScopeSummary(scopeAll: boolean, scopes: WebhookScope[]) {
  const { t } = useI18n();
  const pills = useScopePills(scopes);
  if (scopeAll) return { text: t("webhooks.scope.all"), empty: false };
  if (pills.length === 0) return { text: t("webhooks.scope.none"), empty: true };
  return {
    text: pills.map((p) => `${p.folder} · ${p.detail}`).join(", "),
    empty: false,
  };
}

// The editor shows the scope as one pill per folder, in sidebar order. Names
// in pick order hid which folder a feed was in and how much of it was picked.
// The tree opens in its own dialog, because inline it filled the editor.
export function ScopePicker({
  scopeAll,
  scopes,
  onChange,
}: {
  scopeAll: boolean;
  scopes: WebhookScope[];
  onChange: (scopeAll: boolean, scopes: WebhookScope[]) => void;
}) {
  const { t } = useI18n();
  const total = useScopeTotal(scopeAll, scopes);
  const [choosing, setChoosing] = useState(false);
  const pills = useScopePills(scopes);
  const shown = pills.slice(0, SUMMARY_FOLDERS);
  const hidden = pills.length - shown.length;
  const open = () => setChoosing(true);

  return (
    <div className="flex items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 py-0.5">
        {scopeAll ? (
          <span className="text-sm">{t("webhooks.scope.all")}</span>
        ) : pills.length === 0 ? (
          <span className="text-sm text-amber-600">{t("webhooks.scope.none")}</span>
        ) : (
          <>
            {shown.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={open}
                aria-label={`${pill.folder}: ${pill.detail}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 text-sm hover:bg-accent max-md:min-h-11"
              >
                <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="shrink-0 font-medium">{pill.folder}</span>
                <span className="text-muted-foreground" aria-hidden>·</span>
                <span className="min-w-0 truncate text-muted-foreground">{pill.detail}</span>
              </button>
            ))}
            {hidden > 0 && (
              <button
                type="button"
                onClick={open}
                className="rounded-md px-1.5 py-0.5 text-sm text-muted-foreground hover:bg-accent max-md:min-h-11"
              >
                {t("webhooks.scope.moreFolders", { count: hidden })}
              </button>
            )}
          </>
        )}
      </div>
      <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={open}>
        {t("webhooks.scope.choose")}
      </Button>
      <Dialog open={choosing} onOpenChange={setChoosing}>
        {/* Base UI skips the backdrop of a nested dialog, and without it
            this one blurred into the editor behind. */}
        <DialogPortal>
          <DialogOverlay forceRender />
        </DialogPortal>
        <DialogContent className="flex max-h-[calc(var(--fork-dvh)_*_0.85_-_var(--fork-inset-y))] w-full max-w-[520px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
          <DialogHeader className="border-b px-5 py-4 pr-12">
            <DialogTitle className="text-base font-semibold">
              {t("webhooks.scope.choose")}
            </DialogTitle>
            <DialogDescription>{t("webhooks.scope.total", { count: total })}</DialogDescription>
          </DialogHeader>
          <ScopeTree scopeAll={scopeAll} scopes={scopes} onChange={onChange} />
          <DialogFooter className="border-t px-5 py-3">
            <Button type="button" onClick={() => setChoosing(false)}>
              {t("webhooks.scope.done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// A simplified sidebar: same folders, order and favicons, so the owner finds a
// feed where they already know it is. Collapse state is local on purpose: the
// sidebar's store is shared and saved, so folding here would fold the sidebar.
function ScopeTree({
  scopeAll,
  scopes,
  onChange,
}: {
  scopeAll: boolean;
  scopes: WebhookScope[];
  onChange: (scopeAll: boolean, scopes: WebhookScope[]) => void;
}) {
  const { t } = useI18n();
  const { data: groups = [] } = useGroups();
  const { feeds } = useFeedLookup();
  const feedsByGroup = useFeedsByGroup();
  const [query, setQuery] = useState("");

  const groupIds = new Set(scopes.flatMap((s) => s.group_id ?? []));
  const feedIds = new Set(scopes.flatMap((s) => s.feed_id ?? []));
  const feedsOf = (groupId: number) => feedsByGroup[groupId] ?? NO_FEEDS;
  // Folders picked when the tree opened stay listed, so unticking a hidden
  // one does not make its row vanish under the pointer.
  const [pinned] = useState(() => groupIds);

  // Folders holding picked feeds start open, so a saved scope reads at a glance.
  const [open, setOpen] = useState<Set<number>>(
    () =>
      new Set(
        groups
          .filter((g) => feedsOf(g.id).some((f) => feedIds.has(f.id)))
          .map((g) => g.id),
      ),
  );
  const toggleOpen = (groupId: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });

  const toggleGroup = (groupId: number, on: boolean) => {
    // A picked folder covers its feeds, so their own entries would be noise.
    const inGroup = new Set(feedsOf(groupId).map((f) => f.id));
    const rest = scopes.filter(
      (s) =>
        s.group_id !== groupId &&
        (s.feed_id === undefined || !inGroup.has(s.feed_id)),
    );
    onChange(false, on ? [...rest, { group_id: groupId }] : rest);
  };
  const toggleFeed = (feedId: number, on: boolean) =>
    onChange(
      false,
      on
        ? [...scopes, { feed_id: feedId }]
        : scopes.filter((s) => s.feed_id !== feedId),
    );

  // A folder-name match shows the whole folder; otherwise only matching
  // feeds show, under their folder.
  const q = query.trim().toLowerCase();
  const visible = scopeGroups(
    groups,
    feeds,
    new Set([...pinned, ...groupIds]),
  ).flatMap((g) => {
    const all = feedsOf(g.id);
    if (!q || g.name.toLowerCase().includes(q)) return [{ group: g, shown: all }];
    const hits = all.filter((f) => f.name.toLowerCase().includes(q));
    return hits.length > 0 ? [{ group: g, shown: hits }] : [];
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <label className="flex items-center gap-2 border-b px-5 py-2.5 text-sm font-medium max-md:min-h-11">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-primary"
          checked={scopeAll}
          onChange={(e) => onChange(e.target.checked, scopes)}
        />
        {t("webhooks.scope.all")}
      </label>
      {/* All feeds keeps the picks underneath, so unticking it restores them. */}
      <div
        className={cn("flex min-h-0 flex-1 flex-col", scopeAll && "pointer-events-none opacity-50")}
        aria-disabled={scopeAll}
      >
          <label className="flex items-center gap-2 border-b px-5">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={scopeAll}
              placeholder={t("webhooks.scope.search")}
              aria-label={t("webhooks.scope.search")}
              className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground max-md:h-11 max-md:text-base"
            />
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1">
            {visible.length === 0 && (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                {t("webhooks.scope.noMatch")}
              </p>
            )}
            {visible.map(({ group, shown }) => {
              const whole = groupIds.has(group.id);
              const all = feedsOf(group.id);
              const picked = all.filter((f) => feedIds.has(f.id)).length;
              // Searching opens every folder that still shows, so matches
              // inside a folded folder are not hidden.
              const isOpen = q !== "" || open.has(group.id);
              return (
                <div key={group.id}>
                  <div className="flex items-center gap-1.5 px-2 py-1 hover:bg-accent/40 max-md:min-h-11">
                    <button
                      type="button"
                      onClick={() => toggleOpen(group.id)}
                      aria-expanded={isOpen}
                      aria-label={t("webhooks.scope.toggleFolder", { name: group.name })}
                      className="shrink-0 rounded-md p-0.5 hover:bg-foreground/10 max-md:p-2"
                    >
                      <ChevronRight
                        className={cn(
                          "h-4 w-4 text-muted-foreground transition-transform",
                          isOpen && "rotate-90",
                        )}
                      />
                    </button>
                    <label className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-primary"
                        checked={whole}
                        // Dimming alone left them reachable by Tab, and Space
                        // then turned All feeds off.
                        disabled={scopeAll}
                        onChange={(e) => toggleGroup(group.id, e.target.checked)}
                      />
                      <span className="min-w-0 truncate">{group.name}</span>
                    </label>
                    {(whole || picked > 0) && (
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                        {whole
                          ? t("webhooks.scope.allOf", { count: all.length })
                          : t("webhooks.scope.someOf", { picked, count: all.length })}
                      </span>
                    )}
                  </div>
                  {isOpen &&
                    shown.map((feed) => (
                      <label
                        key={feed.id}
                        className={cn(
                          "flex items-center gap-2 py-1 pr-2 pl-[3.25rem] text-[13px] hover:bg-accent/40 max-md:min-h-11 max-md:pl-[4.25rem]",
                          whole && "text-muted-foreground",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="size-4 shrink-0 accent-primary"
                          checked={whole || feedIds.has(feed.id)}
                          disabled={scopeAll || whole}
                          onChange={(e) => toggleFeed(feed.id, e.target.checked)}
                        />
                        <FeedFavicon
                          src={getFaviconUrl(feed.link, feed.site_url)}
                          className="h-4 w-4"
                        />
                        <span className="min-w-0 truncate">{feed.name}</span>
                      </label>
                    ))}
                </div>
              );
            })}
          </div>
      </div>
    </div>
  );
}
