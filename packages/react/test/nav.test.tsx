// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { memoryStore, type DeltaStore } from "@malleabo/core";
import type { Ask } from "@malleabo/ai";
import { catalogFrom, malleable, Sidebar, Surface, useMalleabo, useNav, type MalleaboUI } from "../src/index.js";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const Text = ({ text = "sales" }: { text?: "sales" | "stock" }) => <i>{text}</i>;
/** A menu as an app might write it. */
function MyMenu({ look }: { look: "words" | "count" }) {
  const nav = useNav();
  return <b>{look === "count" ? `${nav.pills.length} pages` : nav.pills.map((p) => p.name).join("+")}</b>;
}
const { catalog, components } = catalogFrom(
  {
    version: 1,
    pages: {
      home: { base: [{ id: "a", type: "Text" }] },
      stock: { base: [{ id: "a", type: "Text", props: { text: "stock" } }] },
      close: { name: "Month end", malleable: false, pill: "optional", base: [{ id: "a", type: "Text" }] },
      settings: { malleable: false, pill: "always" },
    },
    frame: [{ id: "menu", type: "Sidebar" }],
  },
  {
    Text: malleable(Text, { about: "Text", sizes: ["s"], props: { text: ["sales", "stock"] } }),
    Sidebar: malleable(Sidebar, { about: "The pages", sizes: ["s"], sides: ["left", "right"] }),
    MyMenu: malleable(MyMenu, { about: "Another menu", sizes: ["s"], sides: ["top"], props: { look: ["words", "count"] } }),
  },
);

let root: Root, box: HTMLElement, ui: MalleaboUI, opened: string[];
function App({ store, page, ask }: { store: DeltaStore; page?: string; ask?: Ask }) {
  ui = useMalleabo({ catalog, store, ask, app: "x", user: "ana", page, onPage: (p) => void opened.push(p) });
  return <Surface tree={ui.tree} components={components} nav={ui.nav}>{ui.nav.page?.id === "settings" && <em>our own settings</em>}</Surface>;
}
const show = (props: Parameters<typeof App>[0]) => act(async () => root.render(<App {...props} />));
const pills = () => [...box.querySelectorAll("[data-pill]")].map((e) => (e.getAttribute("aria-current") ? `[${e.textContent}]` : e.textContent));
const press = (selector: string, text?: string) => act(async () => [...box.querySelectorAll<HTMLElement>(selector)].find((e) => !text || e.textContent === text)!.click());
const page = () => box.querySelector("[data-page]")!.textContent;

beforeEach(() => { box = document.createElement("div"); root = createRoot(box); opened = []; });
afterEach(() => act(async () => root.unmount()));

it("the sidebar is a widget: it opens pages, and users add and remove pills", async () => {
  await show({ store: memoryStore() });
  expect([pills(), page()]).toEqual([["[Home]", "Stock", "Settings"], "sales"]);
  await press("[data-pill]", "Stock");
  expect([pills(), page(), opened]).toEqual([["Home", "[Stock]", "Settings"], "stock", ["stock"]]);
  await press("[data-add-page] button", "Month end");
  expect(pills()).toEqual(["Home", "[Stock]", "Settings", "Month end"]);
  await press("[data-unpin]");
  expect(pills()).toEqual(["[Stock]", "Settings", "Month end"]);
  await press("[data-pill]", "Settings");
  expect(page()).toBe("our own settings");
  expect(box.querySelectorAll("[data-side=left] nav")).toHaveLength(1);
});

it("users can hide the sidebar, and bring in another one that the app wrote", async () => {
  await show({ store: memoryStore() });
  await act(async () => void (await ui.commit([{ op: "remove", id: "menu" }, { op: "insert", id: "mine", type: "MyMenu", props: { look: "count" } }], "Other menu")));
  expect([pills(), box.querySelector("[data-side=top]")!.textContent]).toEqual([[], "3 pages"]);
  await act(async () => ui.nav.open("stock"));
  expect(box.querySelector("[data-side=top]")!.textContent).toBe("3 pages");
});

it("without a sidebar widget, pages still work", async () => {
  const plain = catalogFrom({ version: 1, pages: { home: { base: [{ id: "a", type: "Text" }] }, stock: {} } }, { Text: malleable(Text, { about: "Text", sizes: ["s"] }) });
  function Bare() {
    ui = useMalleabo({ catalog: plain.catalog, store, app: "x", user: "ana" });
    return <><Sidebar nav={ui.nav} href={(p) => `/${p}`} /><Surface tree={ui.tree} components={plain.components} /></>;
  }
  const store = memoryStore();
  await act(async () => root.render(<Bare />));
  expect(pills()).toEqual(["[Home]", "Stock"]);
  expect(box.querySelector("a")!.getAttribute("href")).toBe("/home");
  await press("[data-pill]", "Stock");
  expect([pills(), ui.tree.nodes]).toEqual([["Home", "[Stock]"], []]);
});

it("undo opens the page the change was on", async () => {
  await show({ store: memoryStore() });
  await act(async () => void (await ui.commit([{ op: "remove", id: "a" }], "Drop it")));
  await act(async () => ui.nav.open("stock"));
  expect(page()).toBe("stock");
  await act(async () => ui.undo());
  expect([ui.nav.page?.id, page()]).toEqual(["home", "sales"]);
  await act(async () => ui.nav.pin("close"));
  await act(async () => ui.nav.open("stock"));
  await act(async () => ui.undo());
  expect(ui.nav.page?.id).toBe("stock"); // a pill isn't on any one page
});

it("pills can be dragged into another order, and moved with the keyboard", async () => {
  document.body.append(box);
  await show({ store: memoryStore() });
  const li = (id: string) => box.querySelector<HTMLElement>(`[data-drag=${id}]`)!, button = (id: string) => li(id).querySelector("button")!;
  // 40 pixels each, one below the other
  const measure = () => box.querySelectorAll<HTMLElement>("[data-drag]").forEach((e, i) => { e.getBoundingClientRect = () => ({ left: 0, top: i * 40, width: 100, height: 40 }) as DOMRect; });
  const point = (type: string, target: EventTarget, y: number, pointerType = "mouse") => target.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, pointerType, button: 0, clientX: 5, clientY: y }));
  measure();
  await act(async () => { point("pointerdown", button("settings"), 100); point("pointermove", window, 90); point("pointermove", window, 25); });
  expect([li("settings").dataset.dragging, li("stock").style.transform]).toEqual(["", "translateY(40px)"]);
  await act(async () => { point("pointerup", window, 25); button("settings").click(); });
  await act(() => new Promise<void>((done) => setTimeout(done, 80)));
  expect(pills()).toEqual(["[Home]", "Settings", "Stock"]); // and the click that ends a drag opened nothing
  expect([li("settings").dataset.dragging, li("stock").style.transform]).toEqual([undefined, ""]);
  expect(ui.deltas[0]!.why).toBe("Move Settings in the sidebar");

  // Moving a finger scrolls. Escape puts it back.
  measure();
  await act(async () => { point("pointerdown", button("stock"), 100, "touch"); point("pointermove", window, 20, "touch"); point("pointerup", window, 20, "touch"); });
  await act(async () => { point("pointerdown", button("stock"), 100); point("pointermove", window, 5); window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); point("pointerup", window, 5); });
  expect(ui.deltas).toHaveLength(1);

  await act(async () => { button("stock").focus(); button("stock").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); });
  await act(() => new Promise<void>((done) => setTimeout(done, 80)));
  expect(pills()).toEqual(["[Home]", "Stock", "Settings"]);
  expect(document.activeElement?.textContent).toBe("Stock");
  box.remove();
});

it("opening a page adds its pill, and undo takes both back", async () => {
  const store = memoryStore();
  await show({ store });
  expect(pills()).not.toContain("Month end");
  await act(async () => ui.nav.open("close"));
  expect(pills()).toEqual(["Home", "Stock", "Settings", "[Month end]"]);
  await act(async () => ui.nav.open("home"));
  await act(async () => ui.nav.open("close"));
  expect(ui.deltas).toHaveLength(1);
  await act(async () => ui.undo());
  expect([ui.nav.page?.id, pills()]).toEqual(["home", ["[Home]", "Stock", "Settings"]]);
});

it("asking can open a page, and the router can decide which one is open", async () => {
  const store = memoryStore(), sent: (string | undefined)[] = [];
  const ask: Ask = async ({ page }) => { sent.push(page); return { kind: "do", label: "Open Stock", ops: [], go: "stock", p: 0.9 }; };
  await show({ store, ask });
  await act(async () => void (await ui.ask("stock")));
  expect([ui.nav.page?.id, sent, ui.deltas.length]).toEqual(["stock", ["home"], 0]);
  await show({ store, ask, page: "close" });
  expect([ui.nav.page?.id, ui.nav.page?.malleable]).toEqual(["close", false]);
  await expect(ui.commit([{ op: "remove", id: "a" }], "x")).rejects.toThrow(/can't be changed/);
  await show({ store, ask, page: "nope" });
  expect(ui.nav.page?.id).toBe("home");
});
