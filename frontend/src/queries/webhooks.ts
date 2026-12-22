import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { webhookAPI, type WebhookDraft } from "@/lib/api";

const webhooksKey = ["webhooks"] as const;

// Sends end in the background after a pull, retries included, so the page
// polls to show each row's last result without a reload.
const LAST_RESULT_POLL_MS = 15_000;

// Shared by the page and the Manage feeds coverage markers, so both read one
// cache. Only the page adds the poll: the markers don't show last results.
export const webhooksQuery = {
  queryKey: webhooksKey,
  queryFn: async () => (await webhookAPI.list()).data,
};

export function useWebhooks() {
  return useQuery({ ...webhooksQuery, refetchInterval: LAST_RESULT_POLL_MS });
}

// `id` set updates that webhook; unset creates one (the draft's own `id`
// still names the webhook whose secrets a duplicate carries over).
export function useSaveWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, draft }: { id?: number; draft: WebhookDraft }) =>
      id === undefined ? webhookAPI.create(draft) : webhookAPI.update(id, draft),
    onSuccess: () => qc.invalidateQueries({ queryKey: webhooksKey }),
  });
}

export function useSetWebhookEnabled() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      webhookAPI.setEnabled(id, enabled),
    onSettled: () => qc.invalidateQueries({ queryKey: webhooksKey }),
  });
}

export function useDeleteWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => webhookAPI.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: webhooksKey }),
  });
}
