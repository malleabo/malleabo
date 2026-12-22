// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { browserStore, defineCatalog, memoryStore, StaleError, type DeltaStore, type Grants, type Key, type Op } from "@malleabo/core";
import type { Ask, Outcome } from "@malleabo/ai";
import { AskBar, useMalleabo, type MalleaboUI } from "../src/index.js";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const catalog = defineCatalog({ version: 1, widgets: { Kpi: { about: "One number", sizes: ["s"], props: {}, defaults: {} } } });
const insert = (id: string): Op[] => [{ op: "insert", id, type: "Kpi" }];

let root: Root, ui: MalleaboUI;
function Page({ store, user }: { store: DeltaStore; user: string }) {
  ui = useMalleabo({ catalog, store, app: "shop", user });
  return null;
}
const show = (store: DeltaStore, user = "ana") => act(async () => root.render(<Page store={store} user={user} />));
const ids = () => ui.tree.nodes.map((n) => n.id);

beforeEach(() => { root = createRoot(document.createElement("div")); });
afterEach(() => act(async () => root.unmount()));

it("commits, switches off and undoes", async () => {
  await show(memoryStore());
  expect(ui.ready).toBe(true);
  await act(async () => void (await ui.commit(insert("a"), "Add a")));
  await act(async () => void (await ui.commit(insert("b"), "Add b")));
  expect(ids()).toEqual(["a", "b"]);
  await act(() => ui.setOff(ui.deltas[0]!.id, true));
  expect(ids()).toEqual(["b"]);
  await act(() => ui.undo());
  expect(ids()).toEqual([]);
  expect(ui.deltas).toHaveLength(1);
});

it("with browserStore, edits are still there after the page is opened again", async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) });
  await show(browserStore());
  await act(async () => void (await ui.commit(insert("a"), "Add a")));
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  await show(browserStore());
  expect(ids()).toEqual(["a"]);
  vi.unstubAllGlobals();
});

const guarded = defineCatalog({
  version: 1,
  widgets: { Kpi: catalog.widgets.Kpi, Pay: { about: "Salaries", sizes: ["s"], props: {}, defaults: {} } },
  base: { density: "comfortable", nodes: [{ id: "pay", type: "Pay", size: "s", props: {} }, { id: "kpi", type: "Kpi", size: "s", props: {} }] },
});
let drawn: string[][];
function Guarded(props: { store: DeltaStore; user: string; access?: Grants | null | (() => Promise<Grants>); enabled?: boolean; ask?: Ask }) {
  ui = useMalleabo({ catalog: guarded, app: "shop", ...props });
  drawn.push(ui.tree.nodes.map((n) => n.id));
  return null;
}
const guard = (props: Parameters<typeof Guarded>[0]) => { drawn = []; return act(async () => root.render(<Guarded {...props} />)); };

it("draws nothing until access is known, then only what is allowed", async () => {
  await guard({ store: memoryStore(), user: "ana", access: async () => ({ Kpi: true }) });
  expect(drawn[0]).toEqual([]);
  expect(drawn.flat()).not.toContain("pay");
  expect(ids()).toEqual(["kpi"]);
  expect(Object.keys(ui.catalog.widgets)).toEqual(["Kpi"]);
  await expect(ui.commit([{ op: "insert", id: "p", type: "Pay" }], "x")).rejects.toThrow(/not in version/);
});

it("if access can't be loaded it stays empty and says why, and reload recovers", async () => {
  let down = true;
  await guard({ store: memoryStore(), user: "ana", access: async () => { if (down) throw new Error("offline"); return { Kpi: true }; } });
  expect([ids(), ui.ready, ui.error?.message]).toEqual([[], false, "offline"]);
  down = false;
  await act(() => ui.reload());
  expect([ids(), ui.ready, ui.error]).toEqual([["kpi"], true, null]);
});

it("changing user never shows the last user's widgets, not even for a frame", async () => {
  const store = memoryStore(), boss = async () => ({ Kpi: true, Pay: true }) as Grants, packer = async () => ({ Kpi: true }) as Grants;
  await guard({ store, user: "boss", access: boss });
  expect(ids()).toEqual(["pay", "kpi"]);
  await guard({ store, user: "packer", access: packer });
  expect(drawn.flat()).not.toContain("pay");
  expect(ids()).toEqual(["kpi"]);
});

it("the kill switch still respects access", async () => {
  await guard({ store: memoryStore(), user: "ana", access: async () => ({ Kpi: true }), enabled: false });
  expect(ids()).toEqual(["kpi"]);
  expect(ui.ready).toBe(true);
});

it("the kill switch leaves saved edits alone", async () => {
  const store = memoryStore(), key: Key = { app: "shop", user: "ana" };
  await store.append(key, { id: "a", base: 1, why: "x", ops: insert("a") }, null);
  await guard({ store, user: "ana", enabled: false });
  expect(ids()).toEqual(["pay", "kpi"]);
  await expect(ui.undo()).rejects.toThrow(/switched off/);
  await expect(ui.setOff("a", true)).rejects.toThrow(/switched off/);
  expect(await store.list(key)).toEqual([{ id: "a", base: 1, why: "x", ops: insert("a") }]);
});

it("takes a ready-made manifest, and null while there isn't one", async () => {
  const store = memoryStore();
  for (const access of [null, undefined]) { // undefined is what `session?.access` gives while a session loads
    await guard({ store, user: "ana", access });
    expect(drawn.flat()).toEqual([]);
  }
  await guard({ store, user: "ana", access: { Kpi: true } });
  expect(ids()).toEqual(["kpi"]);
  expect(drawn.length).toBeLessThan(4); // a new object each render must not cause a loop
});

it("a save doesn't ask for access again, but one made before access arrives doesn't lose it", async () => {
  let asked = 0;
  const gate = Promise.withResolvers<void>(), store = memoryStore();
  await guard({ store, user: "ana", access: async () => { asked++; await gate.promise; return { Kpi: true }; } });
  await act(async () => { const undone = ui.undo(); gate.resolve(); await undone; });
  expect(ids()).toEqual(["kpi"]);
  const before = asked;
  await act(async () => void (await ui.commit(insert("a"), "Add a")));
  expect([ids(), asked]).toEqual([["kpi", "a"], before]);
});

it("ask does what is clear, remembers what it touched, and leaves guesses to the user", async () => {
  const store = memoryStore(), heard: Parameters<Ask>[0][] = [];
  let answer: Outcome = { kind: "do", label: "Show kpi", ops: [{ op: "insert", id: "k", type: "Kpi" }], p: 0.9 };
  const ask: Ask = async (input) => { heard.push(input); return answer; };
  await guard({ store, user: "ana", ask });
  await act(async () => void (await ui.ask("show the number")));
  expect(ids()).toEqual(["pay", "kpi", "k"]);
  expect(ui.deltas[0]!.why).toBe("show the number");
  answer = { kind: "ask", options: [{ label: "Remove kpi", ops: [{ op: "remove", id: "k" }], p: 0.3 }] };
  let out!: Outcome;
  await act(async () => { out = await ui.ask("hmm, that"); });
  expect([heard[1]!.last, heard[1]!.deltas.length, heard[1]!.version]).toEqual([["k"], 1, 1]);
  expect(ids()).toEqual(["pay", "kpi", "k"]);
  await act(async () => { if (out.kind === "ask") await ui.choose(out.options[0]!, "hmm, that"); });
  expect(ids()).toEqual(["pay", "kpi"]);
  answer = { kind: "do", label: "Undo the last change", ops: [], undo: true, p: 0.9 };
  await act(async () => void (await ui.ask("undo")));
  expect(ids()).toEqual(["pay", "kpi", "k"]);
  await guard({ store, user: "bo", ask });
  await act(async () => void (await ui.ask("undo"))); // nothing to undo: no error
  expect(heard.at(-1)!.last).toEqual([]); // and nothing left over from the last user
  await guard({ store, user: "ana" });
  await expect(ui.ask("x")).rejects.toThrow(/`ask` option/);
});

it("reports a failed load, and reload recovers", async () => {
  const db = memoryStore();
  let down = true;
  await show({ ...db, list: async (key) => { if (down) throw new Error("offline"); return db.list(key); } });
  expect(ui.error?.message).toBe("offline");
  expect(ui.ready).toBe(false);
  down = false;
  await act(() => ui.reload());
  expect(ui.error).toBeNull();
  expect(ui.ready).toBe(true);
});

it("refuses a stale save and pulls in the other device's change", async () => {
  const store = memoryStore(), key: Key = { app: "shop", user: "ana" };
  await show(store);
  await act(async () => void (await ui.commit(insert("a"), "Add a")));
  // The other device undoes and saves, so the count is unchanged.
  await store.undo(key);
  await store.append(key, { id: "other", base: 1, why: "Add z", ops: insert("z") }, null);
  await act(async () => { await expect(ui.commit(insert("b"), "Add b")).rejects.toThrow(StaleError); });
  expect(ids()).toEqual(["z"]);
});

it("a save that finishes after the user changes doesn't show the old user's screen", async () => {
  const db = memoryStore();
  const gate = Promise.withResolvers<void>();
  const store: DeltaStore = { ...db, append: async (...args) => { await gate.promise; return db.append(...args); } };
  await show(store, "ana");
  const saving = ui.commit(insert("a"), "Add a");
  await show(store, "bo");
  await act(async () => { gate.resolve(); await saving; });
  expect(ids()).toEqual([]);
  expect(await db.list({ app: "shop", user: "ana" })).toHaveLength(1);
});

const add = (id: string): Outcome => ({ kind: "do", label: `Show ${id}`, ops: insert(id), p: 0.9 });
const sleep = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
let shownIn: HTMLElement;
async function bar(ask: Ask, store = memoryStore()) {
  function Live() {
    ui = useMalleabo({ catalog, store, ask, app: "shop", user: "ana", pause: 10 });
    return <AskBar ui={ui} live />;
  }
  shownIn = document.createElement("div");
  await act(async () => root.unmount());
  root = createRoot(shownIn);
  await act(async () => root.render(<Live />));
  return store;
}

it("previews while typing, saves nothing until asked, and then doesn't ask the model again", async () => {
  const ask = vi.fn<Ask>(async ({ text }) => add(text.split(" ").at(-1)!));
  const store = await bar(ask);
  act(() => ui.preview("show a"));
  act(() => ui.preview("show ab"));
  await sleep(30);
  expect(ask).toHaveBeenCalledTimes(1);
  expect([ids(), ui.previewing?.kind, ui.deltas.length]).toEqual([["ab"], "do", 0]);
  expect(shownIn.textContent).toMatch(/Preview: Show ab\. Press Enter/);
  act(() => ui.preview(""));
  expect(ids()).toEqual([]);
  act(() => ui.preview("show ab"));
  await sleep(30);
  await act(async () => void (await ui.ask("show ab")));
  expect(ask).toHaveBeenCalledTimes(1);
  expect([ids(), ui.previewing, (await store.list({ app: "shop", user: "ana" })).length]).toEqual([["ab"], null, 1]);
  await act(async () => void (await ui.ask("show ab").catch(() => {})));
  expect(ask).toHaveBeenCalledTimes(2); // the screen has changed, so the old answer no longer counts
});

it("the ask bar doesn't ask while typing unless told to", async () => {
  const ask = vi.fn<Ask>(async () => add("a"));
  function Quiet() {
    ui = useMalleabo({ catalog, store, ask, app: "shop", user: "ana", pause: 10 });
    return <AskBar ui={ui} />;
  }
  const store = memoryStore(), page = document.createElement("div");
  await act(async () => root.unmount());
  root = createRoot(page);
  await act(async () => root.render(<Quiet />));
  const input = page.querySelector("input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "show a"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await sleep(30);
  expect(ask).not.toHaveBeenCalled();
  await act(async () => void page.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect([ask.mock.calls.length, ids()]).toEqual([1, ["a"]]);
});

it("an answer that comes late doesn't replace the preview of what was typed since", async () => {
  const slow = Promise.withResolvers<Outcome>();
  await bar(async ({ text }) => (text === "show old" ? slow.promise : add("new")));
  act(() => ui.preview("show old"));
  await sleep(30);
  act(() => ui.preview("show new"));
  await sleep(30);
  await act(async () => slow.resolve(add("old")));
  expect(ids()).toEqual(["new"]);
});

it("the ask bar offers guesses, does the one picked, and shows what went wrong", async () => {
  let outcome: Outcome | Error = { kind: "ask", options: [{ label: "Show a", ops: insert("a"), p: 0.3 }] };
  await bar(async () => { if (outcome instanceof Error) throw outcome; return outcome; });
  const submit = async (text: string) => {
    const input = shownIn.querySelector("input")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => void shownIn.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  };
  await submit("hmm a?");
  await act(async () => shownIn.querySelector<HTMLButtonElement>("[data-ask-options] button")!.click());
  expect([ids(), ui.deltas[0]!.why]).toEqual([["a"], "hmm a?"]);
  outcome = new Error("You've reached the limit for now.");
  await submit("more");
  expect(shownIn.querySelector("[role=status]")!.textContent).toBe("You've reached the limit for now.");
});
