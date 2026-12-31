// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePreferencesStore } from "@/store/preferences";
import { absoluteDateOptions, formatDate, formatListDate } from "./utils";

const now = new Date(2026, 9, 9, 15, 0, 0);
const unix = (d: Date) => Math.floor(d.getTime() / 1000);
const expected = (d: Date) =>
  new Intl.DateTimeFormat("en", absoluteDateOptions(d, now)).format(d);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  usePreferencesStore.getState().setLocale("en");
});

afterEach(() => {
  usePreferencesStore.getState().setDateFormat("relative");
  vi.useRealTimers();
});

describe("formatDate absolute mode", () => {
  beforeEach(() => usePreferencesStore.getState().setDateFormat("absolute"));

  it("shows time only for today", () => {
    const d = new Date(2026, 9, 9, 8, 32);
    const out = formatDate(unix(d));
    expect(out).toBe(expected(d));
    expect(out).not.toMatch(/Oct/);
  });

  it("adds month and day earlier this year", () => {
    const d = new Date(2026, 2, 6, 14, 32);
    const out = formatDate(unix(d));
    expect(out).toBe(expected(d));
    expect(out).toMatch(/Mar/);
    expect(out).not.toMatch(/2026/);
  });

  it("adds the year for earlier years", () => {
    const d = new Date(2025, 9, 6, 14, 32);
    const out = formatDate(unix(d));
    expect(out).toBe(expected(d));
    expect(out).toMatch(/2025/);
  });
});

describe("formatListDate absolute mode", () => {
  beforeEach(() => usePreferencesStore.getState().setDateFormat("absolute"));

  it.each([
    ["today keeps the time", new Date(2026, 9, 9, 8, 32), "8:32 AM"],
    ["earlier this year drops the time", new Date(2026, 2, 6, 14, 32), "Mar 6"],
    ["earlier years add the year", new Date(2025, 9, 6, 14, 32), "Oct 6, 2025"],
  ])("%s", (_name, d, want) => {
    expect(formatListDate(unix(d))).toBe(want);
  });
});

it("keeps relative output by default", () => {
  expect(formatDate(unix(now) - 3 * 3600)).toBe("3 hours ago");
});

describe("Intl formatter caching", () => {
  it("reuses RelativeTimeFormat and DateTimeFormat instances for the same locale and options", () => {
    const dtfSpy = vi.spyOn(Intl, "DateTimeFormat");
    const rtfSpy = vi.spyOn(Intl, "RelativeTimeFormat");
    // Use a supported locale that prior tests have not warmed in the cache.
    usePreferencesStore.getState().setLocale("sv");

    try {
      formatDate(unix(now) - 3 * 3600);
      formatDate(unix(now) - 5 * 3600);
      expect(rtfSpy).toHaveBeenCalledTimes(1);

      usePreferencesStore.getState().setDateFormat("absolute");
      const morning = new Date(2026, 9, 9, 8, 32);
      const noon = new Date(2026, 9, 9, 12, 15);
      formatDate(unix(morning));
      formatDate(unix(noon));
      expect(dtfSpy).toHaveBeenCalledTimes(1);
    } finally {
      dtfSpy.mockRestore();
      rtfSpy.mockRestore();
    }
  });
});
