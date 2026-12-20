// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { safeReturnPath, sendToLogin, takeReturnPath } from "./return-path";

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

describe("sendToLogin", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it("remembers the open page before going to login", () => {
    const location = {
      origin: "http://reader.test",
      pathname: "/feeds/12/all",
      search: "?article=3481",
      hash: "",
      href: "http://reader.test/feeds/12/all?article=3481",
    };
    vi.stubGlobal("location", location);

    sendToLogin();

    expect(location.href).toBe("/login");
    expect(takeReturnPath()).toBe("/feeds/12/all?article=3481");
  });
});
