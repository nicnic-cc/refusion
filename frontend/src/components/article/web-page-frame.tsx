import { LoaderCircle } from "lucide-react";
import { useState, type SyntheticEvent } from "react";
import { useFeedWebCSS } from "@/queries/feed-web-css";
import { cn } from "@/lib/utils";

// The key carries the feed CSS version, so saving or deleting the CSS reloads
// the page; the server injects the CSS, so the URL itself does not change.
export function WebPageFrame({
  articleId,
  feedId,
  src,
  title,
}: {
  articleId: number;
  feedId: number;
  src: string;
  title: string;
}) {
  const css = useFeedWebCSS(feedId);
  return (
    <LoadingFrame
      key={`${articleId}:${css?.updated_at ?? 0}`}
      src={src}
      title={title}
    />
  );
}

// An iframe paints white while it loads, and again for a dark site until its
// stylesheet arrives. The parent cannot change that (Safari still flashed when
// only the iframe's background was themed), so the iframe stays invisible over
// the app's own background until its `load` event. It keeps `bg-white` for
// pages that set no background of their own.
function LoadingFrame({ src, title }: { src: string; title: string }) {
  const [loaded, setLoaded] = useState(false);

  function handleLoad(e: SyntheticEvent<HTMLIFrameElement>) {
    let href: string;
    try {
      href = e.currentTarget.contentWindow?.location.href ?? "";
    } catch {
      // Cross-origin: only a real navigation gets here, never about:blank.
      href = "cross-origin";
    }
    // Some engines may fire `load` for the initial about:blank before the
    // navigation finishes; revealing then would show the loading paint.
    if (href !== "about:blank") setLoaded(true);
  }

  return (
    <div className="relative min-h-0 w-full flex-1 bg-background">
      {!loaded && (
        // Fades in after 300 ms so a page that loads at once never flashes a spinner.
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center animate-in fade-in duration-200 fill-mode-backwards [--tw-animation-delay:300ms]">
          <LoaderCircle className="h-12 w-12 animate-spin text-muted-foreground" />
        </div>
      )}
      <iframe
        src={src}
        title={title}
        onLoad={handleLoad}
        className={cn(
          "absolute inset-0 h-full w-full border-0 bg-white",
          !loaded && "opacity-0",
        )}
        sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms"
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
