import { describe, expect, it } from "vitest";
import type { Webhook } from "@/lib/api";
import {
  feedMarkerNames,
  groupMarkerNames,
  webhookCoversFeed,
} from "./webhook-coverage";

function webhook(over: Partial<Webhook>): Webhook {
  return { enabled: true, scope_all: false, scopes: [], ...over } as Webhook;
}

// Feed 7 sits in folder 3 (Tech).
const feed = { id: 7, group_id: 3 };

// The edit dialog lists every enabled webhook that covers the feed. The row
// markers show a webhook only where its scope names it, switched off too,
// so the row can still open it.
describe("webhook coverage", () => {
  it.each([
    ["its folder", webhook({ scopes: [{ group_id: 3 }] }), true, true, false],
    ["the feed by name", webhook({ scopes: [{ feed_id: 7 }] }), true, false, true],
    ["all feeds", webhook({ scope_all: true }), true, false, false],
    ["another folder and feed", webhook({ scopes: [{ group_id: 7 }, { feed_id: 3 }] }), false, false, false],
    ["an empty scope", webhook({}), false, false, false],
    ["its folder, but disabled", webhook({ enabled: false, scopes: [{ group_id: 3 }] }), false, true, false],
    ["the feed, but disabled", webhook({ enabled: false, scopes: [{ feed_id: 7 }] }), false, false, true],
  ])(
    "a webhook on %s: dialog %s, folder marker %s, feed marker %s",
    (_, w, covers, onFolder, onFeed) => {
      const named = { ...w, name: "hook" };
      expect(webhookCoversFeed(named, feed)).toBe(covers);
      expect(groupMarkerNames([named], feed.group_id)).toEqual(onFolder ? ["hook"] : []);
      expect(feedMarkerNames([named], feed.id)).toEqual(onFeed ? ["hook"] : []);
    },
  );
});
