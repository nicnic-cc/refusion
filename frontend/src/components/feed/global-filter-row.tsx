import { useState } from "react";
import { Filter } from "lucide-react";
import { WithTooltip } from "@/components/common/with-tooltip";
import { filterTooltipKey } from "@/components/feed/feed-filter-control";
import { FilterDialog } from "@/components/feed/filter-dialog";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useGlobalFilter } from "@/queries/global-filter";

export function GlobalFilterRow() {
  const { t } = useI18n();
  const { filter } = useGlobalFilter();
  const [open, setOpen] = useState(false);
  const dim = !filter || !filter.enabled;

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/50 px-3.5 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">
          {t("globalFilter.title")}
        </p>
        <p className="truncate text-[11px] text-muted-foreground">
          {t("globalFilter.description")}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <WithTooltip
          label={t(filterTooltipKey("globalFilter", filter))}
          render={
            <button
              type="button"
              onClick={() => setOpen(true)}
              className={cn(
                "flex items-center gap-1 rounded p-1 text-xs hover:bg-accent max-md:min-h-11 max-md:min-w-11 max-md:justify-center",
                dim ? "text-muted-foreground/70" : "text-foreground",
              )}
              aria-label={t("globalFilter.title")}
            />
          }
        >
          <Filter className="h-3.5 w-3.5 shrink-0" />
        </WithTooltip>
      </div>
      <FilterDialog
        target={{ kind: "global" }}
        filter={filter}
        open={open}
        onOpenChange={setOpen}
      />
    </div>
  );
}
