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
import { useI18n } from "@/lib/i18n";
import { useDeleteWebhook } from "@/queries/webhooks";

// Shared by the Webhooks list and the editor, so a webhook is deleted the
// same way wherever it is opened, Manage feeds included.
export function DeleteWebhookDialog({
  webhook,
  onClose,
  onDeleted,
}: {
  // null keeps the dialog closed.
  webhook: { id: number; name: string } | null;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { t } = useI18n();
  const deleteWebhook = useDeleteWebhook();

  const confirm = async () => {
    if (!webhook) return;
    try {
      await deleteWebhook.mutateAsync(webhook.id);
      toast.success(t("webhooks.toast.deleted"));
      onClose();
      onDeleted?.();
    } catch {
      toast.error(t("webhooks.toast.deleteFailed"));
    }
  };

  return (
    <Dialog open={webhook !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{t("webhooks.deleteConfirm.title")}</DialogTitle>
          <DialogDescription>
            {t("webhooks.deleteConfirm.description", {
              name: webhook?.name ?? "",
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={onClose}
            disabled={deleteWebhook.isPending}
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={confirm}
            disabled={deleteWebhook.isPending}
          >
            {deleteWebhook.isPending ? t("common.deleting") : t("common.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
