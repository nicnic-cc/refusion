import { memo, useCallback, useEffect, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Webhook as WebhookIcon } from "lucide-react";
import { WithTooltip } from "@/components/common/with-tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WebhookEditor } from "@/components/webhook/webhook-editor";
import {
  editTarget,
  newWebhookForm,
  type EditorTarget,
} from "@/components/webhook/webhook-form";
import { FeedOptionRow } from "@/components/feed/feed-option-row";
import type { Webhook, WebhookScope } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { webhooksQuery } from "@/queries/webhooks";

interface CoveredFeed {
  id: number;
  group_id: number;
}

// Conditions are ignored: a webhook covers every feed in its scope, even if
// its conditions later skip some articles.
export function webhookCoversFeed(webhook: Webhook, feed: CoveredFeed) {
  if (!webhook.enabled) return false;
  if (webhook.scope_all) return true;
  return webhook.scopes.some(
    (scope) => scope.feed_id === feed.id || scope.group_id === feed.group_id,
  );
}

// Markers show a webhook only at the level its scope names: folder coverage
// on the folder header, not repeated on each of its feeds. All-feeds webhooks
// show once at the top.
export interface MarkerHook {
  id: number;
  name: string;
  enabled: boolean;
}

// Switched-off webhooks stay listed, so a row whose only webhook is off
// doesn't offer to add one as if it had none.
function markerHooks(webhooks: Webhook[], match: (w: Webhook) => boolean) {
  return webhooks
    .filter(match)
    .map((w): MarkerHook => ({ id: w.id, name: w.name, enabled: w.enabled }));
}

export function buildWebhookMarkerLookups(webhooks: Webhook[]) {
  const byGroupId = new Map<number, MarkerHook[]>();
  const byFeedId = new Map<number, MarkerHook[]>();

  const push = (
    map: Map<number, MarkerHook[]>,
    id: number,
    hook: MarkerHook,
  ) => {
    const list = map.get(id);
    if (list) list.push(hook);
    else map.set(id, [hook]);
  };

  for (const w of webhooks) {
    if (w.scope_all) continue;
    const hook: MarkerHook = { id: w.id, name: w.name, enabled: w.enabled };
    const seenGroups = new Set<number>();
    const seenFeeds = new Set<number>();
    for (const s of w.scopes) {
      if (s.group_id !== undefined && !seenGroups.has(s.group_id)) {
        seenGroups.add(s.group_id);
        push(byGroupId, s.group_id, hook);
      }
      if (s.feed_id !== undefined && !seenFeeds.has(s.feed_id)) {
        seenFeeds.add(s.feed_id);
        push(byFeedId, s.feed_id, hook);
      }
    }
  }

  return { byGroupId, byFeedId };
}

const groupMarkerHooks = (webhooks: Webhook[], groupId: number) =>
  markerHooks(
    webhooks,
    (w) => !w.scope_all && w.scopes.some((s) => s.group_id === groupId),
  );

const feedMarkerHooks = (webhooks: Webhook[], feedId: number) =>
  markerHooks(
    webhooks,
    (w) => !w.scope_all && w.scopes.some((s) => s.feed_id === feedId),
  );

const allFeedsHooks = (webhooks: Webhook[]) =>
  markerHooks(webhooks, (w) => w.scope_all);


export function groupMarkerNames(webhooks: Webhook[], groupId: number) {
  return groupMarkerHooks(webhooks, groupId).map((w) => w.name);
}

export function feedMarkerNames(webhooks: Webhook[], feedId: number) {
  return feedMarkerHooks(webhooks, feedId).map((w) => w.name);
}

// Manage feeds opens a webhook's editor in place, so closing it returns to
// the list. Markers sit in rows far from the one mounted editor, so they
// reach it through this small store instead of a provider around the page.
// `id` edits that webhook. `scope` starts a new one for that folder or feed.
interface OpenEditor {
  key: number;
  id?: number;
  scope?: WebhookScope;
  open: boolean;
}
let openEditor: OpenEditor | null = null;
const editorListeners = new Set<() => void>();
function setOpenEditor(next: OpenEditor | null) {
  openEditor = next;
  for (const l of editorListeners) l();
}
function openWebhookEditor(id: number) {
  setOpenEditor({ key: (openEditor?.key ?? 0) + 1, id, open: true });
}
function openNewWebhookEditor(scope: WebhookScope) {
  setOpenEditor({ key: (openEditor?.key ?? 0) + 1, scope, open: true });
}
function subscribeEditor(listener: () => void) {
  editorListeners.add(listener);
  return () => editorListeners.delete(listener);
}

// Mounted once on Manage feeds.
export function CoverageWebhookEditor() {
  // Navigating away or deleting the last feed can unmount this while the
  // dialog is open. The store outlives the component, so clearing it on
  // unmount keeps a later remount from reopening the stale dialog. Markers
  // live on the same page, so no writer is left needing the state.
  useEffect(() => () => setOpenEditor(null), []);
  const state = useSyncExternalStore(subscribeEditor, () => openEditor);
  const id = state?.id;
  const select = useCallback(
    (webhooks: Webhook[]) => webhooks.find((w) => w.id === id) ?? null,
    [id],
  );
  const webhook = useQuery({ ...webhooksQuery, select }).data ?? null;
  if (!state) return null;
  let target: EditorTarget;
  if (state.scope) {
    target = {
      form: { ...newWebhookForm(), scopeAll: false, scopes: [state.scope] },
    };
  } else if (webhook) {
    target = editTarget(webhook);
  } else {
    return null;
  }
  return (
    <WebhookEditor
      key={state.key}
      target={target}
      open={state.open}
      onOpenChange={(open) => setOpenEditor({ ...state, open })}
    />
  );
}

// Sized like the filter control beside it, so the row's actions line up.
// Dimmed like the filter control when nothing is set, full strength when
// a webhook covers the row.
const markerButtonClass =
  "inline-flex shrink-0 items-center justify-center rounded p-1 hover:bg-accent max-md:min-h-11 max-md:min-w-11";

// No webhook: a dimmed icon that adds one for this row, so every row keeps
// the same actions in the same column. One webhook opens its editor.
// Several open a menu of their names, which also names them on a phone,
// where the tooltip never shows.
// Worded like the filter control's tooltips beside it ("Add filter",
// "Add folder filter"). The names stay, since a row can have several.
const markerLabels = {
  feed: {
    add: "webhooks.coverage.addFeed",
    one: "webhooks.coverage.editFeed",
    many: "webhooks.coverage.editFeedMany",
  },
  folder: {
    add: "webhooks.coverage.addFolder",
    one: "webhooks.coverage.editFolder",
    many: "webhooks.coverage.editFolderMany",
  },
  all: {
    add: null,
    one: "webhooks.coverage.tooltip",
    many: "webhooks.coverage.tooltip",
  },
} as const;

function WebhookMarker({
  hooks,
  level,
  scope,
  className,
}: {
  hooks: MarkerHook[];
  level: keyof typeof markerLabels;
  // Absent on the all-feeds row, which only shows when it has webhooks.
  scope?: WebhookScope;
  className?: string;
}) {
  const { t } = useI18n();
  const labels = markerLabels[level];
  if (hooks.length === 0) {
    if (!scope || !labels.add) return null;
    const addLabel = t(labels.add);
    return (
      <WithTooltip
        label={addLabel}
        render={
          <button
            type="button"
            className={cn(markerButtonClass, "text-muted-foreground/70", className)}
            aria-label={addLabel}
            onClick={() => openNewWebhookEditor(scope)}
          />
        }
      >
        <WebhookIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      </WithTooltip>
    );
  }
  const hookName = (h: MarkerHook) =>
    h.enabled ? h.name : t("webhooks.coverage.off", { name: h.name });
  const label = t(hooks.length === 1 ? labels.one : labels.many, {
    names: hooks.map(hookName).join(", "),
  });
  // Full strength while any of them sends, dimmed like an off filter when
  // none does.
  const anyOn = hooks.some((h) => h.enabled);
  const icon = <WebhookIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />;
  const buttonClass = cn(
    markerButtonClass,
    anyOn ? "text-foreground" : "text-muted-foreground/70",
    className,
  );
  if (hooks.length === 1) {
    return (
      <WithTooltip
        label={label}
        render={
          <button
            type="button"
            className={buttonClass}
            aria-label={label}
            onClick={() => openWebhookEditor(hooks[0].id)}
          />
        }
      >
        {icon}
      </WithTooltip>
    );
  }
  return (
    <DropdownMenu>
      <WithTooltip
        label={label}
        render={
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className={buttonClass}
                aria-label={label}
              />
            }
          />
        }
      >
        {icon}
      </WithTooltip>
      <DropdownMenuContent align="start" className="w-auto">
        {hooks.map((h) => (
          <DropdownMenuItem key={h.id} onClick={() => openWebhookEditor(h.id)}>
            <WebhookIcon />
            {hookName(h)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const GroupWebhookMarker = memo(function GroupWebhookMarker({
  groupId,
  hooks,
}: {
  groupId: number;
  hooks: MarkerHook[];
}) {
  return (
    <WebhookMarker
      hooks={hooks}
      level="folder"
      scope={{ group_id: groupId }}
      className="mr-1"
    />
  );
});

export const FeedWebhookMarker = memo(function FeedWebhookMarker({
  feedId,
  hooks,
}: {
  feedId: number;
  hooks: MarkerHook[];
}) {
  return (
    <WebhookMarker
      hooks={hooks}
      level="feed"
      scope={{ feed_id: feedId }}
    />
  );
});

// Shown next to the global filter row, so an all-feeds webhook is named once
// instead of on every row.
export function AllFeedsWebhooksRow() {
  const { t } = useI18n();
  const hooks = useQuery({ ...webhooksQuery, select: allFeedsHooks }).data ?? [];
  if (hooks.length === 0) return null;

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/50 px-3.5 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">
          {t("webhooks.coverage.allFeeds")}
        </p>
        <p className="truncate text-[11px] text-muted-foreground">
          {hooks.map((h) => h.name).join(", ")}
        </p>
      </div>
      <WebhookMarker hooks={hooks} level="all" />
    </div>
  );
}

// Mounted only while the edit dialog is open, so the app does not fetch
// webhooks on load just for a closed dialog.
export function FeedWebhooksRow({
  feedId,
  groupId,
  onNavigate,
}: {
  feedId: number;
  groupId: number;
  onNavigate: () => void;
}) {
  const { t } = useI18n();
  const select = useCallback(
    (webhooks: Webhook[]) =>
      webhooks.filter((w) =>
        webhookCoversFeed(w, { id: feedId, group_id: groupId }),
      ),
    [feedId, groupId],
  );
  const covering = useQuery({ ...webhooksQuery, select }).data ?? [];
  if (covering.length === 0) return null;

  return (
    <FeedOptionRow
      label={t("webhooks.title")}
      description={t("webhooks.coverage.feedDescription")}
    >
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm sm:justify-end">
        {covering.map((webhook) => (
          <li key={webhook.id}>
            <Link
              to="/webhooks"
              onClick={onNavigate}
              className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
            >
              <WebhookIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              {webhook.name}
            </Link>
          </li>
        ))}
      </ul>
    </FeedOptionRow>
  );
}
