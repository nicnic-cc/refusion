import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  FilterAction,
  FilterJoin,
  FilterOperator,
  FilterRule,
  FilterTrigger,
} from "@/lib/api";
import {
  OPERATORS,
  OPERATOR_LABELS,
  TRIGGERS,
  TRIGGER_LABELS,
  isMediaTrigger,
  wholeWordsApplies,
  type DraftCondition,
  type DraftRule,
} from "@/lib/feed-filter";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

let nextConditionKey = 0;

export function newCondition(): DraftCondition {
  return {
    key: ++nextConditionKey,
    trigger: "title",
    operator: "contains",
    value: "",
  };
}

// A new rule starts with one empty row; `action` only matters to filters.
export function initialDraftRule(
  rule: FilterRule | null | undefined,
  action: FilterAction,
): DraftRule {
  if (!rule) {
    return {
      action,
      join: "and",
      wholeWords: false,
      conditions: [newCondition()],
    };
  }
  return {
    action: rule.action,
    join: rule.join,
    wholeWords: rule.whole_words,
    conditions: rule.conditions.map((c) => ({
      ...newCondition(),
      trigger: c.trigger,
      operator: c.operator ?? "contains",
      value: c.value ?? "",
    })),
  };
}

// The condition rows, join, whole-words and case note shared by the filter
// dialog and the webhook editor. The caller owns the draft and the errors.
export function ConditionEditor({
  draft,
  onEdit,
  rowError,
}: {
  draft: DraftRule;
  onEdit: (fn: (d: DraftRule) => DraftRule) => void;
  rowError: (index: number) => string | null;
}) {
  const { t } = useI18n();
  const editCondition = (key: number, patch: Partial<DraftCondition>) =>
    onEdit((d) => ({
      ...d,
      conditions: d.conditions.map((c) =>
        c.key === key ? { ...c, ...patch } : c,
      ),
    }));
  const joinItems = [
    { value: "and", label: t("feedFilter.join.and") },
    { value: "or", label: t("feedFilter.join.or") },
  ];
  const triggerItems = TRIGGERS.map((v) => ({
    value: v,
    label: t(TRIGGER_LABELS[v]),
  }));
  const operatorItems = OPERATORS.map((v) => ({
    value: v,
    label: t(OPERATOR_LABELS[v]),
  }));

  return (
    <>
      <div className="space-y-3">
        {draft.conditions.map((c, i) => {
          const media = isMediaTrigger(c.trigger);
          const error = rowError(i);
          return (
            <div key={c.key} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-16 shrink-0 text-sm text-muted-foreground">
                  {i === 0 && t("feedFilter.if")}
                  {i === 1 && (
                    <Select
                      items={joinItems}
                      value={draft.join}
                      onValueChange={(v) =>
                        v && onEdit((d) => ({ ...d, join: v as FilterJoin }))
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label={t("feedFilter.field.join")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {joinItems.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {i > 1 && joinItems.find((o) => o.value === draft.join)?.label}
                </div>
                <Select
                  items={triggerItems}
                  value={c.trigger}
                  onValueChange={(v) =>
                    v && editCondition(c.key, { trigger: v as FilterTrigger })
                  }
                >
                  <SelectTrigger aria-label={t("feedFilter.field.trigger")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {triggerItems.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!media && (
                  <>
                    <Select
                      items={operatorItems}
                      value={c.operator}
                      onValueChange={(v) =>
                        v &&
                        editCondition(c.key, {
                          operator: v as FilterOperator,
                        })
                      }
                    >
                      <SelectTrigger
                        aria-label={t("feedFilter.field.operator")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {operatorItems.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      value={c.value}
                      onChange={(e) =>
                        editCondition(c.key, { value: e.target.value })
                      }
                      aria-label={t("feedFilter.field.value")}
                      aria-invalid={error !== null}
                      className="h-9 min-w-32 flex-1"
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </>
                )}
                {i > 0 ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="ml-auto"
                    aria-label={t("feedFilter.removeCondition")}
                    onClick={() =>
                      onEdit((d) => ({
                        ...d,
                        conditions: d.conditions.filter(
                          (x) => x.key !== c.key,
                        ),
                      }))
                    }
                  >
                    <X className="text-muted-foreground" />
                  </Button>
                ) : (
                  <span className="ml-auto size-8 max-md:size-11" />
                )}
              </div>
              {error && (
                <p className="pl-[72px] text-xs text-destructive">{error}</p>
              )}
            </div>
          );
        })}
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            onEdit((d) => ({
              ...d,
              conditions: [...d.conditions, newCondition()],
            }))
          }
        >
          <Plus />
          {t("feedFilter.addCondition")}
        </Button>
      </div>

      <div className="space-y-2">
        <Checkbox
          checked={draft.wholeWords}
          disabled={!wholeWordsApplies(draft.conditions)}
          onChange={(wholeWords) => onEdit((d) => ({ ...d, wholeWords }))}
          label={t("feedFilter.wholeWords")}
        />
        <p className="text-xs text-muted-foreground">
          {t("feedFilter.caseNote")}
        </p>
      </div>
    </>
  );
}

// No ui/checkbox in the shadcn set; a native input keeps keyboard and a11y.
export function Checkbox({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <label
      className={cn(
        "flex w-fit items-center gap-2 text-[13px] max-md:min-h-11",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
