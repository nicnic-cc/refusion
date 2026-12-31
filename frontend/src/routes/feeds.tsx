import { createFileRoute } from "@tanstack/react-router";
import { FeedsSkeleton } from "@/components/feed/feeds-skeleton";

export const Route = createFileRoute("/feeds")({
  // A lazy import alone does not trigger the router's pending UI.
  loader: () => {},
  pendingMs: 0,
  // Do not hold the skeleton after the chunk is ready.
  pendingMinMs: 0,
  pendingComponent: FeedsSkeleton,
});
