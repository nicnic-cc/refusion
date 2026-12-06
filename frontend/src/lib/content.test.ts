// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { processArticleContent } from "./content";

describe("processArticleContent", () => {
  // Feed HTML must not carry utility classes that restyle the app (overlays).
  it("drops the class attribute from feed content", () => {
    const out = processArticleContent('<div class="fixed inset-0 z-50">x</div>');
    expect(out).not.toContain("class=");
  });

  // Real images whose URL merely contains /open/ or /track/ must be kept.
  it.each([
    "https://a.test/open/cover.jpg",
    "https://a.test/track/2024/map.png",
  ])("keeps a content image at %s", (src) => {
    const out = processArticleContent(`<p>t</p><img src="${src}">`);
    expect(out).toContain("<img");
  });

  it("removes a real 1x1 tracking pixel (control)", () => {
    const out = processArticleContent(
      '<p>t</p><img width="1" height="1" src="https://a.test/x.gif">',
    );
    expect(out).not.toContain("<img");
  });

  it.each([
    "https://list-manage.test/track/open.php?u=abc&id=1",
    "https://mailer.test/open.aspx?id=9",
    "https://news.test/track/open/abc123",
  ])("removes the open-tracking image %s", (src) => {
    const out = processArticleContent(`<p>t</p><img src="${src}">`);
    expect(out).not.toContain("<img");
  });

  it("makes kept images lazy and async-decoded", () => {
    const out = processArticleContent('<img src="https://a.test/photo.jpg">');
    expect(out).toContain('loading="lazy"');
    expect(out).toContain('decoding="async"');
  });

  it("keeps valid image dimensions on a kept image", () => {
    const out = processArticleContent(
      '<img width="640" height="480" src="https://a.test/photo.jpg">',
    );
    expect(out).toContain("<img");
    expect(out).toContain('width="640"');
    expect(out).toContain('height="480"');
  });

  it("keeps inline semantics tags and their text", () => {
    const out = processArticleContent(
      "<p>Press <kbd>Ctrl</kbd>, read <mark>marked</mark>, " +
        'see <abbr title="HyperText Markup Language">HTML</abbr>, ' +
        "H<sub>2</sub>O and E=mc<sup>2</sup>.</p>" +
        "<dl><dt>Term</dt><dd>Definition</dd></dl>",
    );
    for (const tag of ["kbd", "mark", "abbr", "sub", "sup", "dl", "dt", "dd"]) {
      expect(out).toContain(`<${tag}`);
    }
    expect(out).toContain("marked");
    expect(out).toContain("Definition");
    expect(out).toContain('title="HyperText Markup Language"');
  });

  it("keeps footnote links and prefixes their ids and fragments", () => {
    const out = processArticleContent(
      '<p>Point<sup><a href="#fn-1" id="fnref-1" data-footnote-ref ' +
        'aria-describedby="footnote-label">1</a></sup></p>' +
        '<section data-footnotes><h2 id="footnote-label">Footnotes</h2>' +
        '<ol><li id="fn-1"><p>Note <a href="#fnref-1" data-footnote-backref ' +
        'aria-label="Back to reference 1">↩</a></p></li></ol></section>' +
        // kramdown writes colons in ids; Safari treats a colon fragment as a
        // new document navigation instead of a scroll.
        '<p><a href="#note:1" id="noteref:1">n</a> <span id="note:1">Note <a href="#noteref:1">back</a></span></p>',
    );
    expect(out).toContain("data-footnotes");
    expect(out).toContain('id="user-content-fnref-1"');
    expect(out).toContain('id="user-content-fn-1"');
    expect(out).toContain('id="user-content-footnote-label"');
    expect(out).toContain('href="#user-content-fn-1"');
    expect(out).toContain('href="#user-content-fnref-1"');
    expect(out).toContain('aria-describedby="user-content-footnote-label"');
    expect(out).toContain("↩");
    expect(out).toContain('id="user-content-noteref-1"');
    expect(out).toContain('id="user-content-note-1"');
    expect(out).toContain('href="#user-content-noteref-1"');
    expect(out).toContain('href="#user-content-note-1"');
    expect(out).not.toContain("user-content-note:1");
    expect(out).not.toContain("user-content-noteref:1");
  });

  it("keeps valid table spans, drops invalid values and wraps the table", () => {
    const out = processArticleContent(
      '<table><tbody><tr><td colspan="2" rowspan="3">wide</td>' +
        '<td colspan="0" rowspan="70000">bad</td></tr></tbody></table>',
    );
    expect(out).toMatch(/<div class="typeset-scroll"><table/);
    expect(out).toContain('colspan="2"');
    expect(out).toContain('rowspan="3"');
    expect(out).not.toContain('colspan="0"');
    expect(out).not.toContain('rowspan="70000"');
  });
});
