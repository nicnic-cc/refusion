import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { getDateFormat, getPreferredLocale } from "@/store/preferences";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function unixToDate(timestamp: number): Date {
  return new Date(timestamp * 1000);
}

// Options are shared with the test so it compares against Intl, not strings.
export function absoluteDateOptions(
  date: Date,
  now: Date,
): Intl.DateTimeFormatOptions {
  const time = { hour: "numeric", minute: "numeric" } as const;
  if (date.toDateString() === now.toDateString()) return time;
  const monthDay = { month: "short", day: "numeric", ...time } as const;
  return date.getFullYear() === now.getFullYear()
    ? monthDay
    : { ...monthDay, year: "numeric" };
}

const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const relativeTimeFormatters = new Map<string, Intl.RelativeTimeFormat>();

function getDateTimeFormat(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}\0${options.year ?? ""}\0${options.month ?? ""}\0${options.day ?? ""}\0${options.hour ?? ""}\0${options.minute ?? ""}`;
  let formatter = dateTimeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    dateTimeFormatters.set(key, formatter);
  }
  return formatter;
}

function getRelativeTimeFormat(locale: string): Intl.RelativeTimeFormat {
  let formatter = relativeTimeFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    relativeTimeFormatters.set(locale, formatter);
  }
  return formatter;
}

export function formatDate(timestamp: number): string {
  const date = unixToDate(timestamp);
  const locale = getPreferredLocale();
  const now = new Date();
  if (getDateFormat() === "absolute") {
    return getDateTimeFormat(locale, absoluteDateOptions(date, now)).format(
      date,
    );
  }
  const diff = now.getTime() - date.getTime();
  const rtf = getRelativeTimeFormat(locale);

  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return rtf.format(0, "second");
  if (minutes < 60) return rtf.format(-minutes, "minute");
  if (hours < 24) return rtf.format(-hours, "hour");
  if (days < 7) return rtf.format(-days, "day");

  return date.toLocaleDateString(locale);
}

// The list row shares its width with the feed name people scan by, so days
// other than today drop the time there. The article view keeps formatDate.
export function formatListDate(timestamp: number): string {
  if (getDateFormat() !== "absolute") return formatDate(timestamp);
  const date = unixToDate(timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatDate(timestamp);
  return getDateTimeFormat(getPreferredLocale(), {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}
