import { Check, Copy, Ellipsis, Pencil, Trash2, X } from "lucide-react";
import { WithTooltip } from "@/components/common/with-tooltip";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import type { Feed, Group, Webhook } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn, formatDate } from "@/lib/utils";
import { webhookHost } from "./webhook-form";

// Folder and feed names, in scope order. A scope row whose target is gone
// is deleted with it, so an unknown id only shows during a refetch.
function scopeNames(
  webhook: Webhook,
  groupById: Map<number, Group>,
  feedById: Map<number, Feed>,
): string[] {
  return webhook.scopes.flatMap((s) => {
    const name =
      s.group_id !== undefined
        ? groupById.get(s.group_id)?.name
        : s.feed_id !== undefined
          ? feedById.get(s.feed_id)?.name
          : undefined;
    return name ? [name] : [];
  });
}

function LastResult({ webhook }: { webhook: Webhook }) {
  const { t } = useI18n();
  const result = webhook.last_result;
  if (!result) {
    return (
      <span className="text-muted-foreground">{t("webhooks.result.none")}</span>
    );
  }
  const ok = result.status_code >= 200 && result.status_code < 300 && !result.error;
  const status =
    result.status_code > 0
      ? t("webhooks.result.status", { status: result.status_code })
      : t("webhooks.result.error");
  const Icon = ok ? Check : X;
  // One centred row, so the status beside its icon and the time share a
  // line. Success is the normal case, so it stays quiet: a failure is the
  // only coloured, heavier result on the list.
  const text = (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Icon
        className={cn("size-3.5 shrink-0", !ok && "text-destructive")}
        aria-hidden
      />
      <span className={cn(!ok && "font-medium text-destructive")}>{status}</span>
      <span aria-hidden>·</span>
      <span>{formatDate(result.at)}</span>
    </span>
  );
  if (!result.error) return text;
  return (
    <>
      <WithTooltip
        label={<span className="wrap-break-word">{result.error}</span>}
        render={<span className="cursor-default" tabIndex={0} />}
      >
        {text}
      </WithTooltip>
      {/* Phones have no hover, so the error sits under the row there. */}
      <span className="line-clamp-2 text-destructive md:hidden">
        {result.error}
      </span>
    </>
  );
}

export function WebhookRow({
  webhook,
  groupById,
  feedById,
  toggling,
  onToggle,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  webhook: Webhook;
  groupById: Map<number, Group>;
  feedById: Map<number, Feed>;
  toggling: boolean;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const names = webhook.scope_all
    ? []
    : scopeNames(webhook, groupById, feedById);
  const noFeeds = !webhook.scope_all && names.length === 0;
  const scope = webhook.scope_all
    ? t("webhooks.scope.all")
    : noFeeds
      ? t("webhooks.scope.none")
      : names.join(", ");
  // The switch and menu stay at full strength, so turning a webhook back
  // on doesn't look disabled itself.
  const dim = !webhook.enabled && "opacity-50";

  // One row of a shared bordered list, like Manage feeds' rows, not a card
  // of its own. On a phone the last result takes its own line under the
  // name, which otherwise shrank to a letter or two beside it.
  return (
    <div className="flex items-center gap-3 px-4 py-3 max-md:px-3 max-sm:flex-wrap">
      <button
        type="button"
        onClick={onEdit}
        className={cn(
          "flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left",
          dim,
        )}
      >
        <span className="w-full truncate text-sm font-medium">
          {webhook.name}
        </span>
        <span className="w-full truncate text-xs text-muted-foreground">
          {webhookHost(webhook.url)}
          <span className="mx-1.5">·</span>
          <span className={cn(noFeeds && "text-amber-600")}>{scope}</span>
        </span>
      </button>
      <div
        className={cn(
          "flex min-w-0 shrink flex-col items-end text-right text-xs max-sm:order-last max-sm:w-full max-sm:items-start max-sm:text-left",
          dim,
        )}
      >
        <LastResult webhook={webhook} />
      </div>
      <WithTooltip
        label={t(
          webhook.enabled ? "webhooks.tooltip.turnOff" : "webhooks.tooltip.turnOn",
        )}
        render={
          <Switch
            size="sm"
            checked={webhook.enabled}
            disabled={toggling}
            aria-label={t("webhooks.enabled")}
            onCheckedChange={onToggle}
          />
        }
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("webhooks.actions")}
              className="text-muted-foreground max-md:size-11"
            />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onEdit}>
            <Pencil />
            {t("webhooks.edit")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onDuplicate}>
            <Copy />
            {t("webhooks.duplicate")}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2 />
            {t("common.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
