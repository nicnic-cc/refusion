// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Feed, Group, Webhook, WebhookDraft, WebhookPreview } from "@/lib/api";
import { useSidebarNavigation } from "@/hooks/use-sidebar-navigation";
import { sidebarNodeKey, type SidebarNode } from "@/store";
import { ScopePicker } from "./scope-picker";
import { WebhookEditor } from "./webhook-editor";
import { editTarget, type EditorTarget } from "./webhook-form";

// The sidebar hook navigates through these; the test only watches the calls.
const nav = vi.hoisted(() => ({
  selectAllFeeds: vi.fn(),
  setSelectedGroup: vi.fn(),
  setSelectedFeed: vi.fn(),
  selectTopLevelFilter: vi.fn(),
}));

vi.mock("@/hooks/use-url-state", () => ({
  useUrlActions: () => nav,
}));

vi.mock("@/hooks/use-prefetch-list", () => ({
  usePrefetchList: () => () => {},
}));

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
  conditions: null,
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

const folder = { id: 3, name: "Night sky" } as Group;
const otherFolder = { id: 1, name: "Unsorted" } as Group;
const feed = {
  id: 7,
  group_id: 3,
  name: "Tech Daily",
  link: "https://news.example.test/rss",
} as Feed;

beforeAll(() => {
  // jsdom lacks these; Save scrolls the first missing field into view and
  // useIsMobile subscribes through matchMedia.
  Element.prototype.scrollIntoView = () => {};
  window.matchMedia = (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  nav.selectAllFeeds.mockReset();
  nav.setSelectedGroup.mockReset();
  nav.setSelectedFeed.mockReset();
  nav.selectTopLevelFilter.mockReset();
});

type Call = { url: string; method: string; body: unknown };

function stubApi({
  groups = [folder],
  feeds = [feed],
}: { groups?: Group[]; feeds?: Feed[] } = {}) {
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
        return json({ data: groups, total: groups.length });
      }
      if (url.endsWith("/feeds")) {
        return json({ data: feeds, total: feeds.length });
      }
      if (url.endsWith("/webhooks/preview")) return json({ data: emptyPreview });
      return json({ data: saved });
    }),
  );
  return calls;
}

function withClient(node: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {node}
    </QueryClientProvider>,
  );
}

function renderEditor(target: EditorTarget) {
  return withClient(
    <WebhookEditor target={target} open onOpenChange={() => {}} />,
  );
}

async function savedPut(calls: Call[]) {
  await waitFor(() =>
    expect(calls.find((c) => c.method === "PUT")).toBeDefined(),
  );
  return calls.find((c) => c.method === "PUT")?.body as WebhookDraft;
}

describe("saved header value after a rename", () => {
  // Renaming a saved header must keep its saved value (null), never send "".
  it("sends the saved header value as null after the name gains a space", async () => {
    const calls = stubApi();
    renderEditor(editTarget(saved));

    fireEvent.change(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Header name" }),
      { target: { value: "Authorization " } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const draft = await savedPut(calls);
    expect(draft.headers).toHaveLength(1);
    expect(draft.headers[0].name.trim()).toBe("Authorization");
    expect(draft.headers[0].value).toBeNull();
  });

  // A real rename drops the kept value: the row asks for a new one and
  // Save sends nothing until it has one.
  it("asks for a value and does not save after a real rename", async () => {
    const calls = stubApi();
    renderEditor(editTarget(saved));

    // The secret and the signing secret show the same locked line.
    const locked = screen.getAllByText("Saved · hidden").length;
    fireEvent.change(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Header name" }),
      { target: { value: "X-Token" } },
    );
    expect(screen.getAllByText("Saved · hidden")).toHaveLength(locked - 1);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Required");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  // Control: an untouched saved header keeps its value today.
  it("control: an untouched saved header saves with a null value", async () => {
    const calls = stubApi();
    renderEditor(editTarget(saved));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const draft = await savedPut(calls);
    expect(draft.headers).toEqual([{ name: "Authorization", value: null }]);
  });
});

describe("scope on the hidden default folder", () => {
  // A scope on the empty default folder is shown so it can be removed, or dropped.
  it("does not save a scope the picker cannot show", async () => {
    const calls = stubApi({ groups: [otherFolder, folder], feeds: [feed] });
    renderEditor(editTarget({ ...saved, scopes: [{ group_id: 1 }] }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const draft = await savedPut(calls);
    const shown = screen.queryByRole("button", { name: "Unsorted: all" });
    expect(shown !== null || draft.scopes.length === 0).toBe(true);
  });
});

describe("dimmed scope tree under All feeds", () => {
  // With All feeds checked, the tree's checkboxes are disabled so Space can't untick it.
  it("disables every checkbox in the dimmed tree", async () => {
    stubApi({ groups: [folder], feeds: [feed] });
    const onChange = vi.fn();
    withClient(<ScopePicker scopeAll scopes={[]} onChange={onChange} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Choose folders and feeds" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Show or hide Night sky" }),
    );

    const folderBox = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Night sky",
    });
    const feedBox = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Tech Daily",
    });
    expect(folderBox.disabled).toBe(true);
    expect(feedBox.disabled).toBe(true);

    // A disabled box can't take focus, so Space can't reach it. Space would
    // then act on whatever kept focus, such as All feeds itself.
    folderBox.focus();
    expect(document.activeElement).not.toBe(folderBox);
    const user = userEvent.setup();
    await user.click(feedBox);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("sidebar keys under an open dialog", () => {
  // Shift+J must not navigate the sidebar while the editor dialog is open.
  it("keeps the draft when Shift+J is pressed on a button in the dialog", async () => {
    stubApi();
    const nodes: SidebarNode[] = [
      { key: sidebarNodeKey.all(), kind: "all" },
      { key: sidebarNodeKey.feed(7), kind: "feed", feedId: 7, groupId: 3 },
    ];
    function Layout() {
      useSidebarNavigation(nodes);
      return (
        <WebhookEditor
          target={editTarget(saved)}
          open
          onOpenChange={() => {}}
        />
      );
    }
    withClient(<Layout />);

    const save = await screen.findByRole("button", { name: "Save" });
    save.focus();
    fireEvent.keyDown(save, { key: "j", shiftKey: true });

    expect(nav.selectAllFeeds).not.toHaveBeenCalled();
    expect(nav.setSelectedGroup).not.toHaveBeenCalled();
    expect(nav.setSelectedFeed).not.toHaveBeenCalled();
    expect(nav.selectTopLevelFilter).not.toHaveBeenCalled();
  });
});
