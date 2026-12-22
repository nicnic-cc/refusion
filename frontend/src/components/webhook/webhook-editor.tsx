import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ChevronRight, Plus, Send, Trash2, X } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConditionEditor } from "@/components/feed/condition-editor";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  apiErrorMessage,
  webhookAPI,
  type WebhookDraft,
  type WebhookMethod,
  type WebhookPreview,
  type WebhookTemplateError,
  type WebhookTemplateValue,
  type WebhookTestResult,
} from "@/lib/api";
import { parseConditionError, type DraftRule } from "@/lib/feed-filter";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSaveWebhook } from "@/queries/webhooks";
import { ScopePicker, useScopeSummary } from "./scope-picker";
import { DeleteWebhookDialog } from "./delete-webhook-dialog";
import { SecretInput } from "./secret-input";
import { StatusSwitch } from "@/components/common/status-switch";
import {
  WEBHOOK_METHODS,
  isComplete,
  keepsSavedValue,
  newHeaderRow,
  newSecretRow,
  missingParts,
  sameHeaderName,
  secretRowProblem,
  toDraft,
  type EditorTarget,
  type HeaderRow,
  type SecretRow,
  webhookHost,
  type WebhookForm,
} from "./webhook-form";

const PREVIEW_DEBOUNCE_MS = 400;

interface PreviewState {
  // JSON of the draft this result belongs to; a mismatch means "loading".
  key: string | null;
  data: WebhookPreview | null;
  error: string | null;
}

export function WebhookEditor({
  target,
  open,
  onOpenChange,
}: {
  target: EditorTarget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(var(--fork-dvh)_*_0.9_-_var(--fork-inset-y))] w-full max-w-[760px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[760px]">
        <DialogHeader className="border-b px-5 py-4 pr-12">
          <DialogTitle className="text-base font-semibold">
            {target.editId === undefined
              ? t("webhooks.editor.addTitle")
              : t("webhooks.editor.editTitle")}
          </DialogTitle>
          {/* For screen readers only: the On switch says the same below. */}
          <DialogDescription className="sr-only">
            {t("webhooks.editor.description")}
          </DialogDescription>
        </DialogHeader>
        <WebhookEditorForm
          target={target}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function WebhookEditorForm({
  target,
  onClose,
}: {
  target: EditorTarget;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const ids = useId();
  const save = useSaveWebhook();
  const [form, setForm] = useState<WebhookForm>(target.form);
  const [saveError, setSaveError] = useState<{
    index: number | null;
    message: string;
  } | null>(null);
  // Nothing outside Request says where a webhook sends, so it starts open.
  const [requestOpen, setRequestOpen] = useState(true);
  const [feedsOpen, setFeedsOpen] = useState(true);
  const [conditionsOpen, setConditionsOpen] = useState(
    target.form.conditions.conditions.length > 0,
  );
  const [previewOpen, setPreviewOpen] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const scopeSummary = useScopeSummary(form.scopeAll, form.scopes);
  const [preview, setPreview] = useState<PreviewState>({
    key: null,
    data: null,
    error: null,
  });

  const test = useMutation({
    mutationFn: (d: WebhookDraft) => webhookAPI.test(d),
  });
  // A test result describes the request it sent, so any edit clears it.
  const edit = (patch: Partial<WebhookForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setSaveError(null);
    test.reset();
  };
  const editSecret = (key: number, patch: Partial<SecretRow>) =>
    edit({
      secrets: form.secrets.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    });
  const editConditions = (fn: (d: DraftRule) => DraftRule) => {
    setForm((f) => ({ ...f, conditions: fn(f.conditions) }));
    setSaveError(null);
    test.reset();
  };
  const editHeader = (key: number, patch: Partial<HeaderRow>) =>
    edit({
      headers: form.headers.map((h) => (h.key === key ? { ...h, ...patch } : h)),
    });

  const draft = useMemo(
    () => toDraft(form, target.sourceId),
    [form, target.sourceId],
  );
  const draftKey = JSON.stringify(draft);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      webhookAPI
        .preview(draft, controller.signal)
        .then((res) =>
          setPreview({ key: draftKey, data: res.data ?? null, error: null }),
        )
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setPreview({
            key: draftKey,
            data: null,
            error: apiErrorMessage(err, t("webhooks.error.requestFailed")),
          });
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft, draftKey, t]);


  const previewCurrent = preview.key === draftKey;
  const templateErrors = preview.data?.errors ?? [];
  // Opens Request once when an error appears, so the owner sees it, and
  // leaves the fold to the owner after that.
  const hasTemplateError = templateErrors.length > 0;
  useEffect(() => {
    if (hasTemplateError) setRequestOpen(true);
  }, [hasTemplateError]);
  const partError = (match: (e: WebhookTemplateError) => boolean) =>
    templateErrors.find(match)?.message ?? null;
  const urlError = partError((e) => e.part === "url");
  const bodyError = partError((e) => e.part === "body");
  const headerError = (row: HeaderRow) =>
    partError(
      (e) =>
        e.part === "header" &&
        form.headers.find((h) => sameHeaderName(h.name, e.header ?? ""))
          ?.key === row.key,
    );
  const strayHeaderErrors = templateErrors.filter(
    (e) =>
      e.part === "header" &&
      !form.headers.some((h) => sameHeaderName(h.name, e.header ?? "")),
  );

  const missing = missingParts(form);
  // Missing parts are marked only after a Save press, so a new form doesn't
  // open covered in red.
  const [showMissing, setShowMissing] = useState(false);
  const shown = showMissing ? missing : null;
  const required = t("webhooks.validation.required");

  const handleSave = async () => {
    if (!isComplete(missing)) {
      setShowMissing(true);
      if (missing.url || missing.headers.length > 0 || missing.secrets.length > 0) {
        setRequestOpen(true);
      }
      if (missing.condition !== null) setConditionsOpen(true);
      const first = missing.name
        ? `${ids}-name`
        : missing.url
          ? `${ids}-url`
          : missing.headers.length > 0
            ? `${ids}-header-${missing.headers[0]}`
            : missing.secrets.length > 0
            ? `${ids}-secret-${missing.secrets[0]}`
            : null;
      // Wait a frame so a section opened just now has rendered its field.
      requestAnimationFrame(() => {
        const el = first ? document.getElementById(first) : null;
        el?.focus();
        el?.scrollIntoView({ block: "center" });
      });
      return;
    }
    try {
      await save.mutateAsync({ id: target.editId, draft });
      toast.success(t("webhooks.toast.saved"));
      onClose();
    } catch (err) {
      setSaveError(
        parseConditionError(
          apiErrorMessage(err, t("webhooks.error.requestFailed")),
        ),
      );
    }
  };

  const secretValueMissing = form.secrets.some(
    (s) => !s.removed && secretRowProblem(form, s) === "value",
  );
  const methodItems = WEBHOOK_METHODS.map((m) => ({ value: m, label: m }));
  // A named secret without a value is marked at once, not only on Save:
  // the preview and Send test would otherwise use an empty token silently.
  const secretError = (row: SecretRow) => {
    const found = row.removed ? null : secretRowProblem(form, row);
    const problem =
      shown?.secrets.includes(row.key) ||
      (found === "value" && row.name.trim() !== "")
        ? found
        : null;
    switch (problem) {
      case "name":
        return t("webhooks.validation.secretName");
      case "duplicate":
        return t("webhooks.validation.secretDuplicate");
      case "value":
        return required;
      default:
        return null;
    }
  };
  const conditionRowError = (index: number) =>
    saveError?.index === index
      ? saveError.message
      : shown?.condition === index
        ? t("webhooks.validation.condition")
        : null;
  const conditionCount = form.conditions.conditions.length;
  const conditionsError =
    (saveError !== null &&
      saveError.index !== null &&
      saveError.index < conditionCount) ||
    (shown?.condition ?? null) !== null;
  const saveErrors =
    saveError && !conditionsError ? [saveError.message] : [];
  const previewError = previewCurrent ? preview.error : null;
  const testResult = test.data?.data ?? null;
  const testError = test.error
    ? apiErrorMessage(test.error, t("webhooks.error.requestFailed"))
    : null;
  // The article title read as data here, so the header carries only the
  // test outcome.
  const previewSummary = testResult
    ? testStatus(t, testResult)
    : (testError ?? "");

  const requestParts = (
    <>
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <Field label={t("webhooks.field.method")}>
          <Select
            items={methodItems}
            value={form.method}
            onValueChange={(v) => v && edit({ method: v as WebhookMethod })}
          >
            <SelectTrigger
              className="w-full"
              aria-label={t("webhooks.field.method")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {methodItems.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field
          label={t("webhooks.field.url")}
          htmlFor={`${ids}-url`}
          error={urlError ?? (shown?.url ? required : null)}
        >
          <Input
            id={`${ids}-url`}
            type="url"
            value={form.url}
            onChange={(e) => edit({ url: e.target.value })}
            aria-invalid={urlError !== null || Boolean(shown?.url)}
            placeholder="https://example.com/hook"
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      </div>
  
      <Field
        label={t("webhooks.field.contentType")}
        htmlFor={`${ids}-content-type`}
      >
        <Input
          id={`${ids}-content-type`}
          value={form.contentType}
          onChange={(e) => edit({ contentType: e.target.value })}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
  
      <div className="space-y-2">
        <p className="text-sm font-medium">{t("webhooks.field.headers")}</p>
        {form.headers.map((h) => {
          const needsValue = shown?.headers.includes(h.key) ?? false;
          const error = needsValue ? required : headerError(h);
          const kept = keepsSavedValue(h);
          return (
            <div key={h.key} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={h.name}
                  onChange={(e) => editHeader(h.key, { name: e.target.value })}
                  aria-label={t("webhooks.field.headerName")}
                  placeholder={t("webhooks.field.headerName")}
                  className="w-full sm:w-2/5"
                  autoComplete="off"
                  spellCheck={false}
                />
                <SecretInput
                  // Remounts when a rename drops or restores the kept value,
                  // so the locked line never stays up for a value that is gone.
                  key={String(kept)}
                  id={`${ids}-header-${h.key}`}
                  saved={kept}
                  value={h.value}
                  onChange={(value) => editHeader(h.key, { value })}
                  ariaLabel={t("webhooks.field.headerValue")}
                  placeholder={t("webhooks.field.headerValue")}
                  type="text"
                  invalid={error !== null}
                  className="flex-1"
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("webhooks.removeHeader")}
                  onClick={() =>
                    edit({
                      headers: form.headers.filter((x) => x.key !== h.key),
                    })
                  }
                >
                  <X className="text-muted-foreground" />
                </Button>
              </div>
              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
          );
        })}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => edit({ headers: [...form.headers, newHeaderRow()] })}
        >
          <Plus />
          {t("webhooks.addHeader")}
        </Button>
        {strayHeaderErrors.map((e) => (
          <p key={e.header} className="text-xs text-destructive">
            {e.header}: {e.message}
          </p>
        ))}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">{t("webhooks.field.secrets")}</p>
        {form.secrets.map((row) => {
          const error = secretError(row);
          const name = row.name.trim();
          const problem = error === null ? null : secretRowProblem(form, row);
          return (
            <div key={row.key} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id={`${ids}-secret-${row.key}`}
                  value={row.name}
                  onChange={(e) => editSecret(row.key, { name: e.target.value })}
                  readOnly={row.saved}
                  aria-label={t("webhooks.field.secretName")}
                  aria-invalid={problem === "name" || problem === "duplicate"}
                  placeholder={t("webhooks.field.secretName")}
                  className="w-full sm:w-2/5"
                  autoComplete="off"
                  spellCheck={false}
                />
                <SecretInput
                  saved={row.saved}
                  value={row.value}
                  onChange={(value) => editSecret(row.key, { value })}
                  onRemove={() => editSecret(row.key, { removed: true, value: "" })}
                  onRestore={() => editSecret(row.key, { removed: false })}
                  ariaLabel={t("webhooks.field.secretValue")}
                  placeholder={t("webhooks.field.secretValue")}
                  invalid={problem === "value"}
                  className="flex-1"
                />
                {!row.saved && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("webhooks.removeSecret")}
                    onClick={() =>
                      edit({
                        secrets: form.secrets.filter((x) => x.key !== row.key),
                      })
                    }
                  >
                    <X className="text-muted-foreground" />
                  </Button>
                )}
              </div>
              {error ? (
                <p className="text-xs text-destructive">{error}</p>
              ) : (
                !row.removed && (
                  <p className="font-mono text-xs text-muted-foreground">
                    {`{{.secrets.${name || "<name>"}}}`}
                  </p>
                )
              )}
            </div>
          );
        })}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => edit({ secrets: [...form.secrets, newSecretRow()] })}
        >
          <Plus />
          {t("webhooks.addSecret")}
        </Button>
      </div>
  
      <Field
        label={t("webhooks.field.body")}
        htmlFor={`${ids}-body`}
        hint={t("webhooks.field.bodyHint")}
        error={bodyError}
      >
        <Textarea
          id={`${ids}-body`}
          value={form.body}
          onChange={(e) => edit({ body: e.target.value })}
          aria-invalid={bodyError !== null}
          className="min-h-32 font-mono text-xs md:text-xs"
          spellCheck={false}
        />
      </Field>
      <TemplateValues values={preview.data?.values ?? []} />

      <Field
        label={t("webhooks.field.signingSecret")}
        htmlFor={`${ids}-secret`}
        hint={t("webhooks.field.signingSecretHint")}
      >
        <SecretInput
          id={`${ids}-secret`}
          saved={form.signingSecretSaved}
          value={form.signingSecret}
          onChange={(signingSecret) => edit({ signingSecret })}
          onRemove={() => edit({ signingSecretSaved: false, signingSecret: "" })}
          onRestore={() => edit({ signingSecretSaved: true, signingSecret: "" })}
        />
      </Field>
    </>
  );

  return (
    <>
      <div className="space-y-5 overflow-y-auto p-5">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
          <Field
            label={t("webhooks.field.name")}
            htmlFor={`${ids}-name`}
            error={shown?.name ? required : null}
          >
            <Input
              id={`${ids}-name`}
              value={form.name}
              onChange={(e) => edit({ name: e.target.value })}
              aria-invalid={Boolean(shown?.name)}
              autoComplete="off"
            />
          </Field>
          {/* Here as well as on the Webhooks list, because the editor also
              opens from Manage feeds. Save applies it, as in the filter
              dialog. */}
          <StatusSwitch
            className="self-end justify-self-start"
            checked={form.enabled ?? true}
            onCheckedChange={(enabled) => edit({ enabled })}
            ariaLabel={t("webhooks.enabled")}
            onText={t("common.on")}
            offText={t("common.off")}
            onHint={t("webhooks.status.onHint")}
            offHint={t("webhooks.status.offHint")}
          />
        </div>

        <div className="space-y-3">
          <Section
            title={t("webhooks.field.scope")}
            summary={scopeSummary.text}
            summaryClassName={cn(scopeSummary.empty && "text-amber-600")}
            open={feedsOpen}
            onOpenChange={setFeedsOpen}
          >
            <ScopePicker
              scopeAll={form.scopeAll}
              scopes={form.scopes}
              onChange={(scopeAll, scopes) => edit({ scopeAll, scopes })}
            />
          </Section>

          <Section
            title={t("webhooks.section.conditions")}
            summary={
              conditionCount > 0
                ? t("webhooks.conditions.count", { count: conditionCount })
                : t("webhooks.conditions.none")
            }
            error={conditionsError}
            open={conditionsOpen}
            onOpenChange={setConditionsOpen}
          >
            <div className="space-y-3">
              <ConditionEditor
                draft={form.conditions}
                onEdit={editConditions}
                rowError={conditionRowError}
              />
              {/* The filter dialog's first row has no remove button, so this
                  is the way back to sending every article. */}
              {conditionCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    editConditions((d) => ({ ...d, conditions: [] }))
                  }
                >
                  <X />
                  {t("webhooks.conditions.clear")}
                </Button>
              )}
            </div>
          </Section>

          <Section
            title={t("webhooks.section.request")}
            summary={`${form.method} ${webhookHost(form.url)}`}
            error={
              templateErrors.length > 0 ||
              Boolean(shown?.url) ||
              (shown?.secrets.length ?? 0) > 0
            }
            open={requestOpen}
            onOpenChange={setRequestOpen}
          >
            {requestParts}
          </Section>

          <Section
            title={t("webhooks.section.preview")}
            summary={previewSummary}
            error={previewError !== null}
            open={previewOpen}
            onOpenChange={setPreviewOpen}
          >
            <PreviewPanel
              preview={preview.data}
              loading={!previewCurrent}
              error={previewError}
              testing={test.isPending}
              canTest={form.url.trim() !== "" && !secretValueMissing}
              onTest={() => test.mutate(draft)}
              testResult={testResult}
              testError={testError}
            />
          </Section>
        </div>

        {saveErrors.map((message) => (
          <p key={message} className="text-xs text-destructive">
            {message}
          </p>
        ))}
      </div>

      <div className="flex items-center gap-3 border-t px-5 py-4">
        {/* Here as well as on the Webhooks list, because the editor also
            opens from Manage feeds, which has no menu of its own. */}
        {target.editId !== undefined && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 />
            {t("webhooks.delete")}
          </Button>
        )}
        <div className="flex-1" />
        <Button variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        {/* Save stays enabled: what blocks it is marked on the press. */}
        <Button disabled={save.isPending} onClick={handleSave}>
          {t("common.save")}
        </Button>
      </div>
      <DeleteWebhookDialog
        webhook={
          confirmDelete && target.editId !== undefined
            ? { id: target.editId, name: target.form.name }
            : null
        }
        onClose={() => setConfirmDelete(false)}
        onDeleted={onClose}
      />
    </>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

// Helper calls are code, so they stay untranslated.
const HELPER_EXAMPLES = [
  "{{truncate 80 .item.title}}",
  "{{.item.excerpt | default .feed.name}}",
  '{{date "2006-01-02" .item.pub_date}}',
  "{{.feed.link | raw}}",
];

// Every key a template can read, with its value for the preview article.
// The server builds the list from the data it renders, so it can't drift.
// Folded, because it is reference the owner opens while writing.
function TemplateValues({ values }: { values: WebhookTemplateValue[] }) {
  const { t } = useI18n();
  if (values.length === 0) return null;
  return (
    <Collapsible className="-mt-3">
      <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ChevronRight className="size-3.5 transition-transform group-data-[panel-open]:rotate-90" />
        {t("webhooks.values.title")}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 space-y-2 rounded-md border p-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {values.map((v) => (
            <Fragment key={v.key}>
              <dt className="font-mono">{`{{${v.key}}}`}</dt>
              <dd className="min-w-0 truncate text-muted-foreground">
                {v.value === "" ? (
                  <span className="italic">{t("webhooks.values.empty")}</span>
                ) : (
                  v.value
                )}
              </dd>
            </Fragment>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          {t("webhooks.values.helpers")}{" "}
          <span className="font-mono">{HELPER_EXAMPLES.join(" · ")}</span>
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}

function testStatus(
  t: ReturnType<typeof useI18n>["t"],
  result: WebhookTestResult,
) {
  return result.status_code > 0
    ? t("webhooks.test.status", {
        status: result.status_code,
        ms: result.duration_ms,
      })
    : t("webhooks.test.noResponse", { ms: result.duration_ms });
}

// A folded section still says what it holds through its summary, so the
// editor reads at a glance without scrolling one long form.
function Section({
  title,
  summary,
  summaryClassName,
  error = false,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  summary: string;
  summaryClassName?: string;
  error?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className="rounded-lg border"
    >
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-3 py-2.5 text-left max-md:min-h-11">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
        <span className="shrink-0 text-sm font-medium">{title}</span>
        {error && !open && (
          <span
            role="img"
            aria-label={t("webhooks.section.hasError")}
            className="size-2 shrink-0 rounded-full bg-destructive"
          />
        )}
        {/* Only while folded: an open section shows the same thing below. */}
        {!open && (
          <span
            className={cn(
              "ml-auto min-w-0 truncate text-xs text-muted-foreground",
              summaryClassName,
            )}
          >
            {summary}
          </span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-5 border-t p-4">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

function PreviewPanel({
  preview,
  loading,
  error,
  testing,
  canTest,
  onTest,
  testResult,
  testError,
}: {
  preview: WebhookPreview | null;
  loading: boolean;
  error: string | null;
  testing: boolean;
  canTest: boolean;
  onTest: () => void;
  testResult: WebhookTestResult | null;
  testError: string | null;
}) {
  const { t } = useI18n();
  const request = preview?.request;
  const rendered = request
    ? [
        `${request.method} ${request.url}`,
        ...request.headers.map((h) => `${h.name}: ${h.value}`),
        ...(request.content_type ? [`Content-Type: ${request.content_type}`] : []),
        "",
        request.body,
      ].join("\n")
    : null;
  const ok =
    testResult !== null &&
    testResult.status_code >= 200 &&
    testResult.status_code < 300;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-xs text-muted-foreground">
          {preview &&
            (preview.item
              ? t("webhooks.preview.item", {
                  title: preview.item.title || t("feedFilter.preview.untitled"),
                  feed: preview.item.feed_name,
                })
              : t("webhooks.preview.noItem"))}
        </p>
        <Button
          variant="outline"
          size="sm"
          disabled={!canTest || testing}
          onClick={onTest}
        >
          <Send />
          {testing ? t("webhooks.test.sending") : t("webhooks.test.send")}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {rendered !== null && (
        <pre
          className={cn(
            "max-h-64 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap break-all transition-opacity",
            loading && "opacity-60",
          )}
        >
          {rendered}
        </pre>
      )}
      {(testResult || testError) && (
        <div className="space-y-1.5" aria-live="polite">
          <p className="text-sm font-medium">{t("webhooks.test.result")}</p>
          {testError && (
            <p className="text-xs text-destructive">{testError}</p>
          )}
          {testResult && (
            <>
              <p
                className={cn(
                  "text-xs",
                  ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive",
                )}
              >
                {testStatus(t, testResult)}
                {testResult.error && ` · ${testResult.error}`}
              </p>
              {testResult.response && (
                <pre className="max-h-40 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap break-all">
                  {testResult.response}
                </pre>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
