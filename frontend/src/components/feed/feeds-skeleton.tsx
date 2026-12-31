import { ContentHeader } from "@/components/layout/content-header";

const ROW_WIDTHS = ["w-1/2", "w-2/3", "w-3/5", "w-3/4"];

export function FeedsSkeleton() {
  return (
    <div
      data-testid="feeds-skeleton"
      aria-hidden="true"
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      <ContentHeader>
        <div className="h-5 w-32 rounded bg-accent motion-safe:animate-pulse" />
        <div className="h-4 w-24 rounded bg-accent motion-safe:animate-pulse" />
      </ContentHeader>

      <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-center gap-2 motion-safe:animate-pulse">
          <div className="h-9 flex-1 rounded-md bg-accent max-md:h-11 sm:w-[280px] sm:flex-none" />
          <div className="h-9 w-11 rounded-md bg-accent max-md:h-11 sm:w-24" />
        </div>
        <div className="flex flex-wrap items-center gap-2 motion-safe:animate-pulse">
          <div className="h-9 w-20 rounded-md bg-accent max-md:h-11" />
          {[0, 1, 2, 3].map((action) => (
            <div key={action} className="size-11 rounded-md bg-accent md:h-9 md:w-20" />
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-6 p-4 sm:p-6">
        {[0, 1].map((group) => (
          <div key={group} className="space-y-2">
            <div className="h-6 w-40 rounded bg-accent motion-safe:animate-pulse" />
            {ROW_WIDTHS.map((width) => (
              <div
                key={width}
                className="flex h-14 items-center gap-3 rounded-md border px-3"
              >
                <div className="size-6 shrink-0 rounded-full bg-accent motion-safe:animate-pulse" />
                <div className={`h-4 rounded bg-accent motion-safe:animate-pulse ${width}`} />
                <div className="ml-auto h-6 w-16 rounded bg-accent motion-safe:animate-pulse" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}