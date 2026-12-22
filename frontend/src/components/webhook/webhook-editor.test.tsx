// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Webhook, WebhookPreview } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { WebhookEditor } from "./webhook-editor";
import {
  duplicateTarget,
  editTarget,
  newSecretRow,
  newWebhookForm,
} from "./webhook-form";

const saved: Webhook = {
  id: 7,
  name: "Night owl alerts",
  enabled: false,
  method: "PUT",
  url: "https://hooks.example.test/inbox",
  content_type: "application/json",
  headers: [{ name: "Authorization", value_set: true }],
  body: '{"t": "{{.item.title}}"}',
  secrets_set: ["token"],
  signing_secret_set: true,
  conditions: {
    action: "keep",
    join: "and",
    whole_words: false,
    conditions: [{ trigger: "title", operator: "contains", value: "moon" }],
  },
  scope_all: false,
  scopes: [{ group_id: 3 }],
  last_result: null,
  created_at: 0,
  updated_at: 0,
};

const emptyPreview: WebhookPreview = {
  item: null,
  request: null,
  errors: [],
  values: [],
};

beforeAll(() => {
  // jsdom lacks it; Save scrolls the first missing field into view.
  Element.prototype.scrollIntoView = () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Call = { url: string; method: string; body: unknown };

function setup(
  target: (copyName: (name: string) => string) => Parameters<
    typeof WebhookEditor
  >[0]["target"],
  preview: WebhookPreview = emptyPreview,
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const json = (data: unknown) =>
        new Response(JSON.stringify(data), {
          headers: { "Content-Type": "application/json" },
        });
      if (url.endsWith("/groups")) {
        return json({ data: [{ id: 3, name: "Night sky" }], total: 1 });
      }
      if (url.endsWith("/feeds")) return json({ data: [], total: 0 });
      if (url.endsWith("/webhooks/preview")) return json({ data: preview });
      return json({ data: saved });
    }),
  );
  function Harness() {
    const { t } = useI18n();
    return (
      <WebhookEditor
        target={target((name) => t("webhooks.copyName", { name }))}
        open
        onOpenChange={() => {}}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness />
    </QueryClientProvider>,
  );
  return calls;
}

describe("WebhookEditor", () => {
  // R1/S2: a duplicate copies every field, and its create names the
  // original so the server carries the saved secrets over.
  it("duplicate copies every field and keeps the original's secrets", async () => {
    const calls = setup((copyName) => duplicateTarget(saved, copyName));

    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe(
      "Night owl alerts (copy)",
    );
    expect(screen.getByLabelText<HTMLInputElement>("URL").value).toBe(saved.url);
    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Header name" })
        .value,
    ).toBe("Authorization");
    // The header value, the secret and the signing secret were saved, so
    // each shows the locked line instead of an input.
    expect(screen.getAllByText("Saved · hidden")).toHaveLength(3);
    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Secret name" })
        .value,
    ).toBe("token");
    expect(screen.queryByRole("textbox", { name: "Header value" })).toBeNull();
    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Condition value" })
        .value,
    ).toBe("moon");
    // The copied scope shows as the folder's pill in the editor's summary.
    expect(
      await screen.findByRole("button", { name: "Night sky: all" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(
        calls.find((c) => c.method === "POST" && c.url.endsWith("/webhooks")),
      ).toBeDefined(),
    );
    const create = calls.find(
      (c) => c.method === "POST" && c.url.endsWith("/webhooks"),
    );
    expect(create?.body).toEqual({
      id: 7,
      name: "Night owl alerts (copy)",
      enabled: false,
      method: "PUT",
      url: saved.url,
      content_type: "application/json",
      headers: [{ name: "Authorization", value: null }],
      body: saved.body,
      secrets: { token: null },
      signing_secret: null,
      conditions: saved.conditions,
      scope_all: false,
      scopes: [{ group_id: 3 }],
    });
  });

  // Each template error shows under the field it belongs to.
  it("shows preview errors by the part they belong to", async () => {
    setup(() => editTarget(saved), {
      item: null,
      request: null,
      values: [],
      errors: [
        { part: "url", message: "url went wrong" },
        { part: "header", header: "authorization", message: "header went wrong" },
        { part: "body", message: "body went wrong" },
      ],
    });

    await screen.findByText("body went wrong");
    expect(
      screen.getByLabelText("URL").getAttribute("aria-invalid"),
    ).toBe("true");
    // The fixture's header is saved, so it shows the locked line, not a
    // textbox; its error is checked by the message below.
    expect(
      screen.getByLabelText("Body template").getAttribute("aria-invalid"),
    ).toBe("true");
    expect(screen.getByText("header went wrong")).toBeTruthy();
    expect(screen.getByText("url went wrong")).toBeTruthy();
  });

  // A new secret with no value would save as no secret at all. Save used to
  // grey out with nothing saying why; now the press marks the field and
  // sends nothing.
  it("marks a missing required field on Save instead of saving", async () => {
    const calls = setup(() => ({
      form: {
        ...newWebhookForm(),
        name: "Phone",
        url: "https://push.example.test/",
        secrets: [{ ...newSecretRow(), name: "token" }],
      },
    }));

    const save = screen.getByRole("button", { name: "Save" });
    expect(save.hasAttribute("disabled")).toBe(false);
    fireEvent.click(save);

    const value = await screen.findByLabelText("Secret value");
    await waitFor(() => expect(value.getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByText("Required")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/webhooks"))).toBe(false);
  });
});
