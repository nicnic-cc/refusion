import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Mode = "input" | "locked" | "replacing" | "removed";

// A saved secret can't be read back, so it shows as a locked line with
// Replace and Remove instead of an empty input. An empty input that meant
// "keep the saved value" read as a field still to fill in.
//
// The draft sends null for a kept value, the typed text for a replacement,
// and "" for a removal. `onChange("")` while replacing is what keeps it.
export function SecretInput({
  id,
  saved,
  value,
  onChange,
  onRemove,
  onRestore,
  placeholder,
  ariaLabel,
  type = "password",
  invalid = false,
  className,
}: {
  id?: string;
  saved: boolean;
  value: string;
  onChange: (value: string) => void;
  // Left out where removing has its own control, like a header row's delete.
  onRemove?: () => void;
  onRestore?: () => void;
  placeholder?: string;
  ariaLabel?: string;
  // Header values are plain text while typed; only saved ones are hidden.
  type?: "password" | "text";
  invalid?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  // Typed text on a saved value is a replacement in progress, as when a
  // header renamed and back again remounts this input.
  const [mode, setMode] = useState<Mode>(
    !saved ? "input" : value === "" ? "locked" : "replacing",
  );

  if (mode === "locked" || mode === "removed") {
    const removed = mode === "removed";
    return (
      <div
        className={cn(
          "flex h-9 min-w-0 items-center gap-2 rounded-md border border-dashed px-3 text-sm max-md:h-11",
          invalid && "border-destructive",
          className,
        )}
      >
        <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span
          id={id}
          className={cn(
            "min-w-0 flex-1 truncate text-muted-foreground",
            removed && "line-through",
          )}
        >
          {removed ? t("webhooks.secret.removed") : t("webhooks.secret.saved")}
        </span>
        {removed ? (
          <Button
            variant="ghost"
            size="sm"
            className="-mr-2 shrink-0"
            onClick={() => {
              onRestore?.();
              setMode("locked");
            }}
          >
            {t("webhooks.secret.undo")}
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0"
              onClick={() => setMode("replacing")}
            >
              {t("webhooks.secret.replace")}
            </Button>
            {onRemove && (
              <Button
                variant="ghost"
                size="sm"
                className="-mr-2 shrink-0"
                onClick={() => {
                  onRemove();
                  setMode("removed");
                }}
              >
                {t("webhooks.secret.remove")}
              </Button>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={mode === "replacing" ? t("webhooks.secret.newValue") : placeholder}
        aria-label={ariaLabel}
        aria-invalid={invalid}
        autoComplete="new-password"
        autoFocus={mode === "replacing"}
        spellCheck={false}
      />
      {mode === "replacing" && (
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          onClick={() => {
            onChange("");
            setMode("locked");
          }}
        >
          {t("webhooks.secret.cancel")}
        </Button>
      )}
    </div>
  );
}
