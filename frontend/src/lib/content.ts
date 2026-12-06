import DOMPurify from "dompurify";
import { resolveSafeExternalUrl, toSafeExternalUrl } from "@/lib/safe-url";

const purify = DOMPurify(window);

const ALLOWED_TAGS = [
  "p",
  "br",
  "strong",
  "em",
  "u",
  "s",
  "a",
  "img",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "code",
  "pre",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "div",
  "span",
  "hr",
  "figure",
  "figcaption",
  "details",
  "summary",
  "sup",
  "sub",
  "mark",
  "abbr",
  "kbd",
  "dl",
  "dt",
  "dd",
  "section",
];

// width/height are allowed so isTrackingPixel can see them and kept images can
// reserve their space; stripSizeAttrs and limitImageDimensions then decide
// which survive. "class" is excluded so feeds cannot use the app's own
// utility classes to restyle or overlay the UI. id is allowed for footnote
// targets; SANITIZE_NAMED_PROPS isolates it from the app's own ids.
const ALLOWED_ATTR = [
  "href",
  "src",
  "alt",
  "title",
  "target",
  "rel",
  "open",
  "width",
  "height",
  "id",
  "colspan",
  "rowspan",
  "data-footnotes",
  "data-footnote-ref",
  "data-footnote-backref",
  "aria-describedby",
  "aria-labelledby",
];

// Tags that are meaningful even when empty
const SELF_CLOSING_TAGS = new Set(["br", "hr", "img", "td", "th", "li"]);

// Values wider than this distort the reading column even when max-width
// shrinks the image, and HTML parsers accept only these spans.
const MAX_IMAGE_DIMENSION = 10000;
const MAX_COLSPAN = 1000;
const MAX_ROWSPAN = 65534;
// Safari treats a colon in a fragment as a new document navigation and reloads
// instead of scrolling. Feeds write ids like fn:1, so ids must not keep one.
const FRAGMENT_SAFE_ID = /^[A-Za-z0-9_-]+$/;

const TRACKER_PATTERNS = [
  /feedburner/i,
  /doubleclick/i,
  /\/pixel[./]/i,
  /\/beacon[./]/i,
  // Match open-tracking endpoints (/track/open..., /open.php), not content
  // paths like /open/cover.jpg or /track/2024/map.png.
  /\/track\/open\b/i,
  /\/open\.(php|aspx?|cgi|jsp)\b/i,
  /mail\.google\.com\/.*\/pixel/i,
  /emailtracking/i,
];

function isTrackingPixel(img: HTMLImageElement): boolean {
  const width = img.getAttribute("width");
  const height = img.getAttribute("height");
  if ((width === "1" || width === "0") && (height === "1" || height === "0")) {
    return true;
  }

  const src = img.getAttribute("src") || "";
  return TRACKER_PATTERNS.some((pattern) => pattern.test(src));
}

function isEmptyElement(el: Element): boolean {
  if (SELF_CLOSING_TAGS.has(el.tagName.toLowerCase())) return false;
  if (el.querySelector("img")) return false;
  const text = el.textContent || "";
  return text.trim().length === 0;
}

function collectIds(root: DocumentFragment): Set<string> {
  const ids = new Set<string>();
  for (const element of root.querySelectorAll("[id]")) {
    ids.add(element.id);
  }
  return ids;
}

// Rewrites ids that would break fragment navigation and returns old-to-new for
// the reference passes. Safe ids are kept, so repeated content stays stable.
function normalizeIds(root: DocumentFragment): Map<string, string> {
  const renamed = new Map<string, string>();
  const used = new Set<string>();
  const elements = Array.from(root.querySelectorAll("[id]"));

  for (const element of elements) {
    if (FRAGMENT_SAFE_ID.test(element.id)) used.add(element.id);
  }
  for (const element of elements) {
    const id = element.id;
    if (!id || FRAGMENT_SAFE_ID.test(id)) continue;
    const base = id.replace(/[^A-Za-z0-9_-]/g, "-");
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate)) candidate = `${base}-${suffix++}`;
    used.add(candidate);
    renamed.set(id, candidate);
    element.id = candidate;
  }
  return renamed;
}

// DOM's named-props isolation prefixes feed ids with user-content-, and
// normalizeIds may rename them again, so a reference needs both passes.
function resolveId(
  id: string,
  ids: Set<string>,
  renamed: Map<string, string>,
): string {
  if (ids.has(id)) return renamed.get(id) ?? id;
  const prefixed = `user-content-${id}`;
  return ids.has(prefixed) ? (renamed.get(prefixed) ?? prefixed) : id;
}

function sanitizeAnchors(
  root: DocumentFragment,
  articleUrl: string | null,
  ids: Set<string>,
  renamed: Map<string, string>,
): void {
  for (const node of root.querySelectorAll("a")) {
    const href = node.getAttribute("href");
    // Footnote links point inside the article; they must not become external
    // links in a new tab.
    if (href?.startsWith("#")) {
      node.setAttribute("href", `#${resolveId(href.slice(1), ids, renamed)}`);
      node.removeAttribute("target");
      node.removeAttribute("rel");
      continue;
    }

    const safeHref = resolveSafeExternalUrl(href, articleUrl);
    if (!safeHref) {
      node.removeAttribute("href");
      node.removeAttribute("target");
      node.removeAttribute("rel");
      continue;
    }

    node.setAttribute("href", safeHref);
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
}

const IDREF_ATTRS = ["aria-describedby", "aria-labelledby"];

function rewriteIdRefs(
  root: DocumentFragment,
  ids: Set<string>,
  renamed: Map<string, string>,
): void {
  for (const node of root.querySelectorAll("[aria-describedby], [aria-labelledby]")) {
    for (const attr of IDREF_ATTRS) {
      const value = node.getAttribute(attr);
      if (!value) continue;
      const rewritten = value
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => resolveId(id, ids, renamed))
        .join(" ");
      node.setAttribute(attr, rewritten);
    }
  }
}

function sanitizeImages(root: DocumentFragment, articleUrl: string | null): void {
  for (const node of root.querySelectorAll("img")) {
    const img = node as HTMLImageElement;
    const safeSrc = resolveSafeExternalUrl(node.getAttribute("src"), articleUrl);
    if (!safeSrc) {
      img.remove();
      continue;
    }

    img.setAttribute("src", safeSrc);
    if (isTrackingPixel(img)) {
      img.remove();
      continue;
    }

    // Keeps an image-heavy article from starting every download at once.
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
  }
}

// A positive decimal with no sign or leading zero: the only form HTML accepts
// as a span or image dimension, and safe from Number() rounding.
function parseRangedInteger(value: string | null, max: number): string | null {
  if (value === null || !/^[1-9]\d*$/.test(value)) return null;
  const number = Number(value);
  return number >= 1 && number <= max ? String(number) : null;
}

function stripSizeAttrs(root: DocumentFragment): void {
  for (const node of root.querySelectorAll("[width], [height]")) {
    // Images keep valid dimensions; every other element loses them.
    if (node.tagName.toLowerCase() === "img") continue;
    node.removeAttribute("width");
    node.removeAttribute("height");
  }
}

function limitImageDimensions(root: DocumentFragment): void {
  for (const node of root.querySelectorAll("img")) {
    for (const attr of ["width", "height"]) {
      if (!node.hasAttribute(attr)) continue;
      const value = parseRangedInteger(node.getAttribute(attr), MAX_IMAGE_DIMENSION);
      if (value === null) {
        node.removeAttribute(attr);
      } else {
        node.setAttribute(attr, value);
      }
    }
  }
}

function limitCellSpans(root: DocumentFragment): void {
  for (const cell of root.querySelectorAll(
    "td[colspan], td[rowspan], th[colspan], th[rowspan]",
  )) {
    for (const [attr, max] of [
      ["colspan", MAX_COLSPAN],
      ["rowspan", MAX_ROWSPAN],
    ] as const) {
      if (!cell.hasAttribute(attr)) continue;
      const value = parseRangedInteger(cell.getAttribute(attr), max);
      if (value === null) {
        cell.removeAttribute(attr);
      } else {
        cell.setAttribute(attr, value);
      }
    }
  }
}

function wrapTablesForScroll(root: DocumentFragment): void {
  for (const table of Array.from(root.querySelectorAll("table"))) {
    const wrapper = table.ownerDocument.createElement("div");
    wrapper.className = "typeset-scroll";
    table.parentNode?.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  }
}

function removeEmptyWrappers(root: DocumentFragment): void {
  const elements = Array.from(root.querySelectorAll("*")).reverse();
  for (const element of elements) {
    // An empty <summary> must survive: a <details> without one has no
    // disclosure toggle and its content becomes unreachable.
    if (element.tagName.toLowerCase() === "summary") continue;
    if (isEmptyElement(element)) {
      element.remove();
    }
  }
}

export function processArticleContent(
  html: string,
  articleUrl?: string,
): string {
  const safeArticleUrl = toSafeExternalUrl(articleUrl);
  const fragment = purify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    SANITIZE_NAMED_PROPS: true,
    RETURN_DOM_FRAGMENT: true,
  }) as DocumentFragment;

  const ids = collectIds(fragment);
  const renamed = normalizeIds(fragment);
  sanitizeAnchors(fragment, safeArticleUrl, ids, renamed);
  rewriteIdRefs(fragment, ids, renamed);
  sanitizeImages(fragment, safeArticleUrl);
  stripSizeAttrs(fragment);
  limitImageDimensions(fragment);
  limitCellSpans(fragment);
  wrapTablesForScroll(fragment);
  removeEmptyWrappers(fragment);

  const container = document.createElement("div");
  container.appendChild(fragment);
  return container.innerHTML;
}
