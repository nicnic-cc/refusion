import { api } from "./client";
import type {
  APIResponse,
  ListResponse,
  Webhook,
  WebhookDraft,
  WebhookPreview,
  WebhookTestResult,
} from "./types";

// In anonymous mode, create, update, enable and test answer 403 unless
// FUSION_ALLOW_PRIVATE_WEBHOOKS is true. List, get, disable and delete stay
// open so a webhook can always be stopped.
export const webhookAPI = {
  list: () => api.get<ListResponse<Webhook>>("/webhooks"),

  get: (id: number) => api.get<APIResponse<Webhook>>(`/webhooks/${id}`),

  create: (data: WebhookDraft) =>
    api.post<APIResponse<Webhook>>("/webhooks", data),

  update: (id: number, data: WebhookDraft) =>
    api.put<APIResponse<Webhook>>(`/webhooks/${id}`, data),

  setEnabled: (id: number, enabled: boolean) =>
    api.patch<APIResponse<Webhook>>(`/webhooks/${id}`, { enabled }),

  delete: (id: number) => api.delete<void>(`/webhooks/${id}`),

  preview: (data: WebhookDraft, signal?: AbortSignal) =>
    api.post<APIResponse<WebhookPreview>>("/webhooks/preview", data, signal),

  test: (data: WebhookDraft) =>
    api.post<APIResponse<WebhookTestResult>>("/webhooks/test", data),
};
