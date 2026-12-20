// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { safeReturnPath } from "./return-path";

describe("safeReturnPath", () => {
  it.each([
    ["/feeds/12/all?article=3481", "/feeds/12/all?article=3481"],
    ["/groups/3/unread#top", "/groups/3/unread#top"],
    ["https://evil.example/feeds/1", null],
    ["//evil.example/feeds/1", null],
    ["/\\evil.example", null],
    ["javascript:alert(1)", null],
    ["/login", null],
    ["/", null],
    ["", null],
    [null, null],
  ])("%s -> %s", (raw, want) => {
    expect(safeReturnPath(raw)).toBe(want);
  });
});
