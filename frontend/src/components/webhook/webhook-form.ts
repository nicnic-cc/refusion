import { initialDraftRule } from "@/components/feed/condition-editor";
import type {
  FilterRule,
  Webhook,
  WebhookDraft,
  WebhookMethod,
  WebhookScope,
} from "@/lib/api";
import { buildRule, isConditionComplete, type DraftRule } from "@/lib/feed-filter";

// Values are JSON-escaped by the content type, so the template only writes
// the quotes around them.
export const GENERIC_BODY = `{
  "event": "{{.event}}",
  "title": "{{.item.title}}",
  "link": "{{.item.link}}",
  "excerpt": "{{.item.excerpt}}",
  "feed": "{{.feed.name}}",
  "refusion_url": "{{.item.refusion_url}}"
}`;

export const WEBHOOK_METHODS: readonly WebhookMethod[] = [
  "POST",
  "PUT",
  "PATCH",
  "GET",
  "DELETE",
];

export interface HeaderRow {
  key: number;
  name: string;
  value: string;
  // The name the server holds a value under, which the editor never sees.
  // The server matches kept values by name, so an empty input keeps it only
  // while the row still has that name.
  savedName: string | null;
}

// Header names match the way the server's CanonicalHeaderKey does.
export function sameHeaderName(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function keepsSavedValue(h: HeaderRow): boolean {
  return h.savedName !== null && sameHeaderName(h.name, h.savedName);
}

// A renamed saved header lost its value, and sending "" would store an empty
// token while the owner believes the old one is kept.
export function headerNeedsValue(h: HeaderRow): boolean {
  return h.savedName !== null && !keepsSavedValue(h) && h.value === "";
}

export interface SecretRow {
  key: number;
  name: string;
  value: string;
  // The server holds this secret's value. Its name is then fixed, because
  // the server matches kept values by name.
  saved: boolean;
  // A saved secret the owner removed; Undo brings it back.
  removed: boolean;
}

// What the server accepts as a secret name: a Go template identifier, so
// `.secrets.<name>` can reach it.
export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface WebhookForm {
  name: string;
  enabled?: boolean;
  method: WebhookMethod;
  url: string;
  contentType: string;
  headers: HeaderRow[];
  body: string;
  secrets: SecretRow[];
  signingSecret: string;
  signingSecretSaved: boolean;
  scopeAll: boolean;
  scopes: WebhookScope[];
  // No conditions means everything in scope is sent.
  conditions: DraftRule;
}

// What the editor opens on. `sourceId` names the saved webhook whose secrets
// fill the kept values: the edited one, or the original of a duplicate.
// `editId` is set only when saving updates that webhook.
export interface EditorTarget {
  form: WebhookForm;
  sourceId?: number;
  editId?: number;
}

let nextRowKey = 0;

// `initialDraftRule` starts a rule with one empty row for the filter dialog.
// A webhook starts with none, since an empty list is a valid "send all".
function webhookConditions(rule: FilterRule | null): DraftRule {
  const draft = initialDraftRule(rule, "keep");
  return rule ? draft : { ...draft, conditions: [] };
}

export function newHeaderRow(): HeaderRow {
  return { key: ++nextRowKey, name: "", value: "", savedName: null };
}

export function newSecretRow(): SecretRow {
  return { key: ++nextRowKey, name: "", value: "", saved: false, removed: false };
}

export function newWebhookForm(): WebhookForm {
  return {
    name: "",
    method: "POST",
    url: "",
    contentType: "application/json",
    headers: [],
    body: GENERIC_BODY,
    secrets: [],
    signingSecret: "",
    signingSecretSaved: false,
    scopeAll: true,
    scopes: [],
    conditions: webhookConditions(null),
  };
}

export function formFromWebhook(w: Webhook): WebhookForm {
  return {
    name: w.name,
    enabled: w.enabled,
    method: w.method,
    url: w.url,
    contentType: w.content_type,
    headers: w.headers.map((h) => ({
      ...newHeaderRow(),
      name: h.name,
      savedName: h.value_set ? h.name : null,
    })),
    body: w.body,
    secrets: w.secrets_set.map((name) => ({
      ...newSecretRow(),
      name,
      saved: true,
    })),
    signingSecret: "",
    signingSecretSaved: w.signing_secret_set,
    scopeAll: w.scope_all,
    scopes: w.scopes.map((s) => ({ ...s })),
    conditions: webhookConditions(w.conditions),
  };
}

// What still blocks a save, so the editor can mark each spot instead of
// greying Save out with no reason given.
export interface MissingParts {
  name: boolean;
  url: boolean;
  // Keys of renamed saved header rows with no new value, in form order.
  headers: number[];
  // Keys of secret rows with an empty or invalid name, or a new one with
  // an empty value, in form order.
  secrets: number[];
  // Index of the first condition still half filled, or null.
  condition: number | null;
}

export function missingParts(form: WebhookForm): MissingParts {
  const condition = form.conditions.conditions.findIndex(
    (c) => !isConditionComplete(c),
  );
  return {
    name: form.name.trim() === "",
    url: form.url.trim() === "",
    headers: form.headers.filter(headerNeedsValue).map((h) => h.key),
    secrets: form.secrets
      .filter((s) => !s.removed && secretRowProblem(form, s) !== null)
      .map((s) => s.key),
    condition: condition === -1 ? null : condition,
  };
}

export function isComplete(m: MissingParts): boolean {
  return (
    !m.name &&
    !m.url &&
    m.headers.length === 0 &&
    m.secrets.length === 0 &&
    m.condition === null
  );
}

export type SecretProblem = "name" | "duplicate" | "value";

// Why a secret row can't be saved, or null. A saved secret's name is fixed,
// and an empty input there keeps its value.
export function secretRowProblem(
  form: WebhookForm,
  row: SecretRow,
): SecretProblem | null {
  const name = row.name.trim();
  if (!SECRET_NAME.test(name)) return "name";
  if (
    form.secrets.some(
      (s) => s.key !== row.key && !s.removed && s.name.trim() === name,
    )
  ) {
    return "duplicate";
  }
  if (!row.saved && row.value === "") return "value";
  return null;
}

export function toDraft(form: WebhookForm, sourceId?: number): WebhookDraft {
  return {
    ...(sourceId !== undefined && { id: sourceId }),
    name: form.name,
    ...(form.enabled !== undefined && { enabled: form.enabled }),
    method: form.method,
    url: form.url,
    content_type: form.contentType,
    headers: form.headers.map((h) => ({
      name: h.name,
      value: keepsSavedValue(h) && h.value === "" ? null : h.value,
    })),
    body: form.body,
    // A removed secret is left out, which deletes it on the server.
    secrets: Object.fromEntries(
      form.secrets
        .filter((s) => !s.removed)
        .map((s) => [
          s.name.trim(),
          s.saved && s.value === "" ? null : s.value,
        ]),
    ),
    signing_secret:
      form.signingSecretSaved && form.signingSecret === ""
        ? null
        : form.signingSecret,
    // Conditions always run as a Keep rule on the server.
    conditions:
      form.conditions.conditions.length > 0
        ? { ...buildRule(form.conditions), action: "keep" }
        : null,
    scope_all: form.scopeAll,
    scopes: form.scopeAll ? [] : form.scopes,
  };
}

// The host alone: receivers such as ntfy and Apprise keep topics and keys
// in the URL path. A URL whose host is still a template falls back to the
// text before the path.
export function webhookHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/)[0];
  }
}

export function editTarget(w: Webhook): EditorTarget {
  return { form: formFromWebhook(w), sourceId: w.id, editId: w.id };
}

// Saved secrets can't be read back, so the copy's create names the original
// as its source and the server carries them over.
export function duplicateTarget(
  w: Webhook,
  copyName: (name: string) => string,
): EditorTarget {
  return {
    form: { ...formFromWebhook(w), name: copyName(w.name) },
    sourceId: w.id,
  };
}
