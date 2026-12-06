import type { CSSProperties } from "react";
import {
  useArticleAppearanceStore,
  type ArticleFont,
} from "@/store/article-appearance";

// A system reading stack: the face comes from the reader's OS, so no font is
// bundled. ui-serif is the platform's own reading serif.
const serifStack =
  'ui-serif, Charter, "Iowan Old Style", "Sitka Text", Cambria, Georgia, "Noto Serif CJK SC", "Songti SC", serif';

// Sans is the stylesheet default, so it gets no override at all.
export const articleFontFamilies: Record<ArticleFont, string | undefined> = {
  sans: undefined,
  serif: serifStack,
  mono: "var(--font-geist-mono)",
};

// Inline style for the reading column of the open article. The scale and the
// face live on the column so the title, metadata and body grow together.
export function useArticleAppearanceStyles(): { column: CSSProperties } {
  const font = useArticleAppearanceStore((s) => s.font);
  const scale = useArticleAppearanceStore((s) => s.scale);
  const family = articleFontFamilies[font];

  return {
    column: {
      "--article-scale": scale / 100,
      ...(family && { fontFamily: family }),
    } as CSSProperties,
  };
}
