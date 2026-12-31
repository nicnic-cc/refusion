import { useEffect, useMemo, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusSwitch } from "@/components/common/status-switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Checkbox,
  ConditionEditor,
  initialDraftRule,
} from "@/components/feed/condition-editor";
import {
  apiErrorMessage,
  feedFilterAPI,
  globalFilterAPI,
  groupFilterAPI,
} from "@/lib/api";
import type {
  Feed,
  FeedFilter,
  FilterAction,
  FilterPreview,
  GlobalFilter,
  GlobalPreview,
  Group,
  GroupFilter,
} from "@/lib/api";
import {
  buildRule,
  isConditionComplete,
  parseConditionError,
  type DraftRule,
} from "@/lib/feed-filter";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  useDeleteFeedFilter,
  useDeleteGroupFilter,
  useSaveFeedFilter,
  useSaveGroupFilter,
} from "@/queries/feed-filters";
import {
  useDeleteGlobalFilter,
  useSaveGlobalFilter,
} from "@/queries/global-filter";

const PREVIEW_DEBOUNCE_MS = 300;

const PREVIEW_SUMMARY = {
  feed: "feedFilter.preview.summary",
  group: "groupFilter.preview.summary",
  global: "globalFilter.preview.summary",
} as const satisfies Record<FilterTarget["kind"], TranslationKey>;

interface RowError {
  index: number | null;
  message: string;
}

interface PreviewState {
  // JSON of the rule this result belongs to; a mismatch means "still loading".
  key: string | null;
  data: FilterPreview | GlobalPreview | null;
  error: RowError | null;
}

// What the dialog edits. The global filter is Remove only.
export type FilterTarget =
  | { kind: "feed"; feed: Feed }
  | { kind: "group"; group: Group }
  | { kind: "global" };

type AnyFilter = FeedFilter | GroupFilter | GlobalFilter;

type FilterDialogProps = {
  filter?: AnyFilter;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Folder dialog only, for when the saved-filter list can still be loading
  // at open time: the shell opens at once, but the editable form mounts only
  // once `ready`, so a blank form can never save over a saved filter the
  // user could not see yet. `error` is a first-load failure and `onRetry`
  // fetches the list again; retained data keeps `ready` true through
  // background refetches and refetch errors.
  list?: {
    ready: boolean;
    loading: boolean;
    error: unknown;
    onRetry: () => void;
  };
  // `feed` is shorthand for a feed target.
} & ({ target: FilterTarget } | { feed: Feed });

export function FilterDialog(props: FilterDialogProps) {
  const { filter, open, onOpenChange, list } = props;
  const target: FilterTarget =
    "target" in props ? props.target : { kind: "feed", feed: props.feed };
  const { t } = useI18n();
  const title = {
    feed: t("feedFilter.title"),
    group: t("groupFilter.title"),
    global: t("globalFilter.title"),
  }[target.kind];
  const description =
    target.kind === "feed"
      ? target.feed.name
      : target.kind === "group"
        ? target.group.name
        : t("globalFilter.description");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[calc(var(--fork-dvh)_*_0.9_-_var(--fork-inset-y))] w-full max-w-[680px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px]"
      >
        <DialogHeader className="border-b px-5 py-4 pr-12">
          <DialogTitle className="text-base font-semibold">
            {title}
          </DialogTitle>
          <DialogDescription className="truncate">
            {description}
          </DialogDescription>
        </DialogHeader>
        {!list || list.ready ? (
          <FilterForm
            target={target}
            filter={filter}
            onClose={() => onOpenChange(false)}
          />
        ) : list.loading || !list.error ? (
          <FilterListPending />
        ) : (
          <FilterListFailure
            error={list.error}
            onRetry={list.onRetry}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

// Stands in for the form while the saved-filter list is still loading: a
// blank form could save over a filter that simply has not arrived.
function FilterListPending() {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" />
      {t("article.list.loading")}
    </div>
  );
}

// First-load failure: the request error with a retry, and no form, so
// nothing can be saved over a list the app could not read.
function FilterListFailure({
  error,
  onRetry,
  onClose,
}: {
  error: unknown;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4 p-5">
      <p className="text-sm text-destructive">
        {apiErrorMessage(error, t("feedFilter.error.requestFailed"))}
      </p>
      <div className="flex items-center justify-end gap-3">
        <Button variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button onClick={onRetry}>{t("article.list.retry")}</Button>
      </div>
    </div>
  );
}

// The id the preview, save and delete calls take; null for the global filter.
function targetId(target: FilterTarget): number | null {
  if (target.kind === "feed") return target.feed.id;
  if (target.kind === "group") return target.group.id;
  return null;
}

function FilterForm({
  target,
  filter,
  onClose,
}: {
  target: FilterTarget;
  filter?: AnyFilter;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const saveFeed = useSaveFeedFilter();
  const deleteFeed = useDeleteFeedFilter();
  const saveGroup = useSaveGroupFilter();
  const deleteGroup = useDeleteGroupFilter();
  const saveGlobal = useSaveGlobalFilter();
  const deleteGlobal = useDeleteGlobalFilter();
  // Saved with the rule, like the webhook editor's switch, so Cancel also
  // undoes a flip. A new filter starts on.
  const [enabled, setEnabled] = useState(filter?.enabled ?? true);
  const kind = target.kind;
  const id = targetId(target);
  const saveMutation = { feed: saveFeed, group: saveGroup, global: saveGlobal }[
    kind
  ];
  const deleteMutation = {
    feed: deleteFeed,
    group: deleteGroup,
    global: deleteGlobal,
  }[kind];
  // Folder and global saves re-check many feeds, so the button says so.
  const slowSave = kind !== "feed";
  const [draft, setDraft] = useState(() => initialDraftRule(filter, "remove"));
  const [saveError, setSaveError] = useState<RowError | null>(null);
  const [onlyHidden, setOnlyHidden] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewState>({
    key: null,
    data: null,
    error: null,
  });

  const edit = (fn: (d: DraftRule) => DraftRule) => {
    setDraft(fn);
    setSaveError(null);
  };
  const ready = draft.conditions.every(isConditionComplete);
  const rule = useMemo(() => buildRule(draft), [draft]);
  const ruleKey = JSON.stringify(rule);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      (kind === "feed" && id !== null
        ? feedFilterAPI.preview(id, rule, controller.signal)
        : kind === "group" && id !== null
          ? groupFilterAPI.preview(id, rule, controller.signal)
          : globalFilterAPI.preview(rule, controller.signal)
      )
        .then((res) => {
          setPreview({ key: ruleKey, data: res.data ?? null, error: null });
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setPreview((prev) => ({
            ...prev,
            key: ruleKey,
            error: parseConditionError(
              apiErrorMessage(err, t("feedFilter.error.requestFailed")),
            ),
          }));
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ready, rule, ruleKey, kind, id, t]);

  const previewCurrent = preview.key === ruleKey;
  const loading = ready && !previewCurrent;
  const previewError = ready && previewCurrent ? preview.error : null;

  const rowError = (index: number): string | null =>
    (saveError?.index === index ? saveError.message : null) ??
    (previewError?.index === index ? previewError.message : null);
  const formErrors = [saveError, previewError]
    .filter(
      (e): e is RowError =>
        e !== null && (e.index === null || e.index >= draft.conditions.length),
    )
    .map((e) => e.message);

  const handleSave = async () => {
    try {
      const body = { ...rule, enabled };
      if (target.kind === "feed") {
        await saveFeed.mutateAsync({ feedId: target.feed.id, rule: body });
        toast.success(t("feedFilter.toast.saved"));
      } else if (target.kind === "group") {
        const res = await saveGroup.mutateAsync({
          groupId: target.group.id,
          rule: body,
        });
        toast.success(
          t("groupFilter.toast.saved", { count: res.data?.hidden_total ?? 0 }),
        );
      } else {
        const res = await saveGlobal.mutateAsync(body);
        toast.success(
          t("globalFilter.toast.saved", { count: res.data?.hidden_total ?? 0 }),
        );
      }
      onClose();
    } catch (err) {
      setSaveError(
        parseConditionError(
          apiErrorMessage(err, t("feedFilter.error.requestFailed")),
        ),
      );
    }
  };

  const handleDelete = async () => {
    try {
      if (target.kind === "feed") await deleteFeed.mutateAsync(target.feed.id);
      else if (target.kind === "group")
        await deleteGroup.mutateAsync(target.group.id);
      else await deleteGlobal.mutateAsync();
      toast.success(t("feedFilter.toast.deleted"));
      onClose();
    } catch {
      toast.error(t("feedFilter.toast.deleteFailed"));
    }
  };

  const busy = saveMutation.isPending || deleteMutation.isPending;
  const shownItems = (preview.data?.items ?? []).filter(
    (item) => !onlyHidden || item.hidden,
  );

  return (
    <>
      <div className="space-y-5 overflow-y-auto p-5">
        {/* The switch shares the first row with the action tabs, as it
            shares the Name row in the webhook editor. Save applies it, so
            Cancel also undoes a flip. Its hint follows the action. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {kind !== "global" && (
            <Tabs
              value={draft.action}
              onValueChange={(v) =>
                edit((d) => ({ ...d, action: v as FilterAction }))
              }
            >
              <TabsList>
                <TabsTrigger value="remove">
                  {t("feedFilter.action.remove")}
                </TabsTrigger>
                <TabsTrigger value="keep">
                  {t("feedFilter.action.keep")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          <StatusSwitch
            checked={enabled}
            onCheckedChange={setEnabled}
            ariaLabel={t("feedFilter.enabled")}
            onText={t("common.on")}
            offText={t("common.off")}
            onHint={t(
              draft.action === "keep"
                ? "feedFilter.status.keepHint"
                : "feedFilter.status.removeHint",
            )}
            offHint={t("feedFilter.status.offHint")}
          />
        </div>

        <ConditionEditor draft={draft} onEdit={edit} rowError={rowError} />

        {formErrors.map((message) => (
          <p key={message} className="text-xs text-destructive">
            {message}
          </p>
        ))}

        <div className="space-y-2 border-t pt-4">
          {!ready ? (
            <p className="text-[13px] text-muted-foreground">
              {t("feedFilter.preview.incomplete")}
            </p>
          ) : (
            preview.data &&
            !previewError && (
              <div
                className={cn(
                  "space-y-2 transition-opacity",
                  loading && "opacity-60",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] font-medium">
                    {t(
                      PREVIEW_SUMMARY[kind],
                      {
                        hidden: preview.data.hidden,
                        checked: preview.data.checked,
                      },
                    )}
                  </p>
                  <Checkbox
                    checked={onlyHidden}
                    onChange={setOnlyHidden}
                    label={t("feedFilter.preview.onlyRemoved")}
                  />
                </div>
                {"global_hidden" in preview.data &&
                  preview.data.global_hidden > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t("feedFilter.preview.globalHidden", {
                        count: preview.data.global_hidden,
                      })}
                    </p>
                  )}
                <ul className="max-h-56 divide-y divide-border/50 overflow-y-auto rounded-md border">
                  {shownItems.length === 0 && (
                    <li className="px-3 py-2 text-xs text-muted-foreground">
                      {t("feedFilter.preview.none")}
                    </li>
                  )}
                  {shownItems.map((item) => (
                    <li
                      key={item.id}
                      className={cn(
                        "flex items-center gap-2 px-3 py-1.5 text-[13px]",
                        item.hidden &&
                          "text-muted-foreground line-through opacity-60",
                        "global_hidden" in item &&
                          item.global_hidden &&
                          "text-muted-foreground opacity-60",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {item.title || t("feedFilter.preview.untitled")}
                      </span>
                      {"feed_name" in item && (
                        <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">
                          {item.feed_name}
                        </span>
                      )}
                      {"global_hidden" in item && item.global_hidden && (
                        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                          {t("feedFilter.preview.globalHiddenTag")}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t px-5 py-4">
        {filter ? (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={busy}
            onClick={() => setConfirmDeleteOpen(true)}
          >
            <Trash2 />
            {t("feedFilter.delete")}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-3">
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!ready || busy} onClick={handleSave}>
            {slowSave && saveMutation.isPending
              ? t("globalFilter.applying")
              : t("feedFilter.save")}
          </Button>
        </div>
      </div>

      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{t("feedFilter.deleteConfirm.title")}</DialogTitle>
            <DialogDescription>
              {target.kind === "feed"
                ? t("feedFilter.deleteConfirm.description", {
                    name: target.feed.name,
                  })
                : target.kind === "group"
                  ? t("groupFilter.deleteConfirm.description", {
                      name: target.group.name,
                    })
                  : t("globalFilter.deleteConfirm.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmDeleteOpen(false)}
              disabled={deleteMutation.isPending}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending
                ? t("common.deleting")
                : t("feedFilter.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
