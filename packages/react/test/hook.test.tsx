// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { browserStore, defineCatalog, memoryStore, StaleError, type DeltaStore, type Key, type Op } from "@malleabo/core";
import { useMalleabo, type MalleaboUI } from "../src/index.js";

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
