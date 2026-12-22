import { expect, it } from "vitest";
import { createHandler, httpStore } from "../src/http.js";
import { checkRelease, defineCatalog, memoryStore, propose, resolve, StaleError, type Delta, type Op } from "../src/index.js";

const widgets = {
  Kpi: { about: "One number", sizes: ["s", "m"], props: { days: [7, 30] }, defaults: { days: 30 } },
  Stock: { about: "Stock", sizes: ["m"], props: {}, defaults: {} },
} as const;
const node = (id: string, type: "Kpi" | "Stock") => ({ id, type, size: "m" as const, props: { ...widgets[type].defaults } });
const v1 = defineCatalog({ version: 1, widgets, base: { density: "comfortable", nodes: [node("sales", "Kpi"), node("stock", "Stock")] } });
const edit: Delta = { id: "a", base: 1, why: "Stock first", ops: [{ op: "move", id: "stock", after: "start" }] };

it("starts from the base UI and replays edits over it", () => {
  expect(resolve(v1, []).tree).toEqual(v1.base);
  expect(resolve(v1, [edit]).tree.nodes.map((n) => n.id)).toEqual(["stock", "sales"]);
});

it("checkRelease catches a release that drops an edited base widget", () => {
  const v2 = defineCatalog({ ...v1, version: 2, base: { density: "comfortable", nodes: [node("sales", "Kpi")] } });
  expect(checkRelease(v1, v2, [{ user: "ana", deltas: [edit] }, { user: "bo", deltas: [] }]).broken.map((b) => b.user)).toEqual(["ana"]);
});

it("rejects a bad base and enforces maxWidgets", () => {
  expect(() => defineCatalog({ version: 1, widgets, base: { density: "comfortable", nodes: [{ ...node("x", "Kpi"), props: { days: 9 } }] } })).toThrow(/base/);
  expect(() => propose({ ...v1, maxWidgets: 2 }, [], [{ op: "insert", id: "k", type: "Kpi" }])).toThrow(/at most 2/);
});

it("the browser store and server handler work together, and the server has the last word", async () => {
  const db = memoryStore();
  let who: string | null = "ana";
  const handle = createHandler({ catalog: v1, store: db, app: "shop", user: () => who });
  const store = httpStore("https://shop.test/api/malleabo", async (url, init) => handle(new Request(url as string, init)));
  const key = { app: "shop", user: "someone-else" }; // ignored: the session decides

  await store.append(key, edit, null);
  expect(await store.list(key)).toHaveLength(1);
  expect(await db.list({ app: "shop", user: "ana" })).toHaveLength(1);
  await expect(store.append(key, { ...edit, id: "b" }, null)).rejects.toThrow(StaleError);
  await expect(store.append(key, { ...edit, id: "b", ops: [{ op: "insert", id: "x", type: "Script" }] }, "a")).rejects.toThrow(/not in version 1/);
  await store.setOff(key, "a", true);
  expect((await store.list(key))[0]!.off).toBe(true);
  await store.undo(key);
  expect(await store.list(key)).toEqual([]);
  expect((await handle(new Request("https://shop.test/", { method: "POST", body: "{}" }))).status).toBe(415);
  await expect(store.append(key, { ...edit, ops: [{ op: "density", value: "compact", junk: "x".repeat(70_000) } as Op] }, null)).rejects.toThrow(/too large/);
  who = null;
  await expect(store.list(key)).rejects.toThrow(/Sign in/);
});
