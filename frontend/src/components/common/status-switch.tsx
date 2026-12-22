import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

// An on/off switch shaped like a form field, so it sits on the row of the
// dialog's first control and says its state in words. Off is dashed, the
// look the app already uses for a dormant value ("Saved · hidden").
export function StatusSwitch({
  checked,
  onCheckedChange,
  ariaLabel,
  onText,
  offText,
  onHint,
  offHint,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel: string;
  onText: string;
  offText: string;
  onHint: string;
  offHint: string;
  className?: string;
}) {
  return (
    <label
      className={cn(
        // A fixed width, so the box and its row don't shift when the
        // hint changes length on a flip.
        "inline-flex h-9 min-w-0 cursor-pointer items-center gap-2.5 rounded-md border px-3 text-sm transition-colors max-md:h-11 sm:w-72",
        checked
          ? "border-input bg-input/30"
          : "border-dashed border-input bg-muted/40",
        className,
      )}
    >
      <Switch
        size="sm"
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-label={ariaLabel}
      />
      <span
        className={cn(
          "shrink-0 font-medium",
          !checked && "text-muted-foreground",
        )}
      >
        {checked ? onText : offText}
      </span>
      <span className="truncate text-muted-foreground">
        {checked ? onHint : offHint}
      </span>
    </label>
  );
}
