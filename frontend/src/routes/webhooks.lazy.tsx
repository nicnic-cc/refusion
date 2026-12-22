import { useMemo, useState } from "react";
import { createLazyFileRoute } from "@tanstack/react-router";
import { Plus, Webhook as WebhookIcon } from "lucide-react";
import { toast } from "sonner";
import { ContentHeader } from "@/components/layout/content-header";
import { SidebarTrigger } from "@/components/layout/sidebar-trigger";
import { ScrollBox } from "@/components/scroll-box";
import { Button } from "@/components/ui/button";
import { DeleteWebhookDialog } from "@/components/webhook/delete-webhook-dialog";
import { WebhookEditor } from "@/components/webhook/webhook-editor";
import {
  duplicateTarget,
  editTarget,
  newWebhookForm,
  type EditorTarget,
} from "@/components/webhook/webhook-form";
import { WebhookRow } from "@/components/webhook/webhook-row";
import { apiErrorMessage, type Webhook } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { useFeedLookup } from "@/queries/feeds";
import { useGroups } from "@/queries/groups";
import { useSetWebhookEnabled, useWebhooks } from "@/queries/webhooks";

export const Route = createLazyFileRoute("/webhooks")({
  component: WebhooksPage,
});

function WebhooksPage() {
  const { t } = useI18n();
  const { data: webhooks = [], isLoading } = useWebhooks();
  const { data: groups = [] } = useGroups();
  const { feeds } = useFeedLookup();
  const groupById = useMemo(
    () => new Map(groups.map((g) => [g.id, g])),
    [groups],
  );
  const feedById = useMemo(() => new Map(feeds.map((f) => [f.id, f])), [feeds]);
  const setEnabled = useSetWebhookEnabled();

  // A new key per opening, so the form starts from the target every time.
  const [editor, setEditor] = useState<{
    key: number;
    target: EditorTarget;
  } | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [deleting, setDeleting] = useState<Webhook | null>(null);

  const openEditor = (target: EditorTarget) => {
    setEditor((prev) => ({ key: (prev?.key ?? 0) + 1, target }));
    setEditorOpen(true);
  };

  const toggle = (w: Webhook, enabled: boolean) =>
    setEnabled.mutate(
      { id: w.id, enabled },
      {
        onError: (err) =>
          toast.error(apiErrorMessage(err, t("webhooks.toast.toggleFailed"))),
      },
    );


  return (
    <>
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <ContentHeader>
          <div className="flex items-center gap-1 max-md:gap-3">
            <SidebarTrigger />
            <h1 className="text-lg font-semibold">{t("webhooks.title")}</h1>
          </div>
          <Button
            className="max-md:h-11"
            onClick={() => openEditor({ form: newWebhookForm() })}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {t("webhooks.add")}
          </Button>
        </ContentHeader>

        <ScrollBox className="min-h-0 flex-1">
          <div className="space-y-2 p-4 sm:p-6">
            {!isLoading && webhooks.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-12 text-center text-sm text-muted-foreground">
                <WebhookIcon className="h-5 w-5" />
                {t("webhooks.empty")}
              </div>
            )}
            {webhooks.length > 0 && (
              <div className="divide-y rounded-lg border bg-card">
            {webhooks.map((w) => (
              <WebhookRow
                key={w.id}
                webhook={w}
                groupById={groupById}
                feedById={feedById}
                toggling={
                  setEnabled.isPending && setEnabled.variables?.id === w.id
                }
                onToggle={(enabled) => toggle(w, enabled)}
                onEdit={() => openEditor(editTarget(w))}
                onDuplicate={() =>
                  openEditor(
                    duplicateTarget(w, (name) =>
                      t("webhooks.copyName", { name }),
                    ),
                  )
                }
                onDelete={() => setDeleting(w)}
              />
            ))}
              </div>
            )}
          </div>
        </ScrollBox>
      </div>

      {editor && (
        <WebhookEditor
          key={editor.key}
          target={editor.target}
          open={editorOpen}
          onOpenChange={setEditorOpen}
        />
      )}

      <DeleteWebhookDialog
        webhook={deleting}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
