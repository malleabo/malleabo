import { expect, it } from "vitest";
import { checkRelease, defineAccess, defineCatalog, listPages, memoryStore, openPage, propose, resolve, restrict, type Delta, type Op } from "../src/index.js";
import { createHandler } from "../src/http.js";

const on = (...nodes: [string, string][]) => ({ density: "comfortable" as const, nodes: nodes.map(([id, type]) => ({ id, type, size: "s" as const, props: {} })) });
const w = (about: string) => ({ about, sizes: ["s" as const, "l" as const], props: {}, defaults: {} });
const app = defineCatalog({
  version: 1,
  widgets: { Sales: w("Sales"), Orders: w("Orders"), Pay: w("Salaries"), Menu: { ...w("The menu"), sides: ["left", "right", "top"] } },
  settings: { theme: { about: "colors", values: ["light", "dark"] } },
  frame: [{ id: "menu", type: "Menu", size: "s", side: "left", props: {} }],
  pages: {
    home: { base: on(["sales", "Sales"], ["orders", "Orders"]) },
    orders: { name: "Orders", base: on(["orders", "Orders"]) },
    close: { name: "Month end", malleable: false, base: on(["sales", "Sales"], ["pay", "Pay"]) },
    reports: { pill: "optional" },
    settings: { malleable: false, pill: "always" },
    hidden: { pill: false },
  },
});
let n = 0;
const delta = (page: string | undefined, ...ops: Op[]): Delta => ({ id: `d${n++}`, base: 1, why: "x", ...(page && { page }), ops });
const see = (page: string | undefined, deltas: Delta[], catalog = app) => { const { tree, conflicts } = resolve(openPage(catalog, page), deltas); return { ids: tree.nodes.map((x) => (x.side ? `${x.id}@${x.side}` : x.id)), pills: tree.pills, theme: tree.settings?.theme, conflicts: conflicts.map((c) => c.message) }; };
const START = ["home", "orders", "close", "settings"];

it("each page has its own screen, and edits stay on the page they were made on", () => {
  const edits = [delta("orders", { op: "insert", id: "extra", type: "Sales" }), delta("home", { op: "remove", id: "orders" })];
  expect(see("home", edits)).toEqual({ ids: ["menu@left", "sales"], pills: START, theme: "light", conflicts: [] });
  expect(see("orders", edits)).toMatchObject({ ids: ["menu@left", "orders", "extra"], conflicts: [] });
  expect(see("reports", edits).ids).toEqual(["menu@left"]);
  expect(see(undefined, edits)).toEqual(see("home", edits));
});

it("settings, pills and side widgets belong to every page", () => {
  const edits = [delta("orders", { op: "setting", name: "theme", value: "dark" }, { op: "pin", page: "reports", after: "home" }, { op: "unpin", page: "close" }, { op: "dock", id: "menu", side: "right" })];
  for (const page of ["home", "orders", "close"]) expect(see(page, edits)).toMatchObject({ theme: "dark", pills: ["home", "reports", "orders", "settings"], conflicts: [] });
  expect(see("close", edits).ids[0]).toBe("menu@right");
  const gone = [...edits, delta("home", { op: "remove", id: "menu" })];
  expect(see("orders", gone).ids).toEqual(["orders"]);
  expect(see("orders", [...gone, delta("close", { op: "insert", id: "menu-2", type: "Menu", side: "top" })]).ids).toEqual(["orders", "menu-2@top"]);
});

it("a locked page can't be changed, but the theme and the menu still can", () => {
  const close = openPage(app, "close"), change = (op: Op) => () => propose(close, [], [op]);
  for (const op of [{ op: "remove", id: "sales" }, { op: "insert", id: "x", type: "Orders" }, { op: "move", id: "pay", after: "start" }, { op: "density", value: "compact" }] satisfies Op[]) expect(change(op)).toThrow(/this page can't be changed/);
  for (const op of [{ op: "setting", name: "theme", value: "dark" }, { op: "dock", id: "menu", side: "top" }, { op: "remove", id: "menu" }, { op: "pin", page: "reports" }] satisfies Op[]) expect(change(op)).not.toThrow();
  // A page that is locked later keeps the edits, and says so.
  expect(see("close", [delta("close", { op: "remove", id: "sales" })])).toMatchObject({ ids: ["menu@left", "sales", "pay"], conflicts: ["this page can't be changed"] });
});

it("only pills that may change do", () => {
  const change = (op: Op) => () => propose(app, [], [op]);
  expect(change({ op: "unpin", page: "settings" })).toThrow(/stays/);
  expect(change({ op: "pin", page: "hidden" })).toThrow(/has no pill/);
  expect(change({ op: "unpin", page: "reports" })).toThrow(/no pill to remove/);
  expect(change({ op: "pin", page: "nope" })).toThrow(/not in version/);
  expect(change({ op: "pin", page: "reports", after: "nope" })).toThrow(/no pill "nope"/);
  expect(change({ op: "dock", id: "menu", side: "bottom" })).toThrow(/sides: left, right, top/);
  expect(change({ op: "dock", id: "sales", side: "left" })).toThrow(/not a side widget/);
  expect(propose(app, [], [{ op: "pin", page: "orders", after: "start" }]).pills).toEqual(["orders", "home", "close", "settings"]);
  expect(listPages(app, resolve(app, []).tree).map((p) => [p.name, p.pinned, p.movable, p.malleable])).toEqual([["Home", true, true, true], ["Orders", true, true, true], ["Month end", true, true, false], ["Reports", false, true, true], ["Settings", true, false, false], ["Hidden", false, false, true]]);
});

it("a page has to be granted, and hidden pages leave no trace", () => {
  const access = defineAccess<string>(app, (role) => ({ Sales: true, Orders: true, Menu: true, Pay: role === "boss", "page:home": role !== "temp", "page:orders": true, "page:close": role === "boss" }));
  const mine = restrict(app, access.manifest("staff"));
  expect(see("home", [], mine)).toMatchObject({ ids: ["menu@left", "sales", "orders"], pills: ["home", "orders"] });
  expect(JSON.stringify(openPage(mine))).not.toMatch(/Month end|Salaries|"pay"/);
  expect(() => openPage(mine, "close")).toThrow(/not in version/);
  expect(() => propose(mine, [], [{ op: "unpin", page: "close" }])).toThrow(/not in version/);
  expect(() => propose(mine, [], [{ op: "pin", page: "orders", after: "close" }])).toThrow(/no pill/);
  expect([access.allows("staff", "page:close"), access.allows("boss", "page:close")]).toEqual([false, true]);
  expect(see(undefined, [], restrict(app, access.manifest("temp"))).ids).toEqual(["menu@left", "orders"]); // the first page they may have
  expect(see(undefined, [], restrict(app, {}))).toEqual({ ids: [], pills: [], theme: "light", conflicts: [] });
  expect(see(undefined, [], restrict(openPage(app, "close"), access.manifest("staff"))).ids).toContain("orders");
  expect(() => defineAccess(app, () => ({ "page:nope": true })).manifest(null)).toThrow(/no page "nope"/);
});

it("a pill the user removed stays removed while they can't see the page", () => {
  const edits = [delta("home", { op: "unpin", page: "close" })];
  expect(see("home", edits, restrict(app, { Sales: true, "page:home": true })).pills).toEqual(["home"]);
  expect(see("home", edits).pills).not.toContain("close");
});

it("old edits land on the first page, follow a rename, and are reported if their page is gone", () => {
  const { pages, frame: _, ...rest } = app, before: Delta[] = [{ id: "old", base: 1, why: "x", ops: [{ op: "remove", id: "orders" }] }];
  expect(see("home", before).ids).toEqual(["menu@left", "sales"]);
  const edits = [delta("orders", { op: "insert", id: "extra", type: "Sales" }), delta("orders", { op: "unpin", page: "orders" })], { orders, ...others } = pages;
  const renamed = defineCatalog({ ...app, version: 2, pages: { ...others, shipping: orders }, migrations: [{ to: 2, renamePage: { orders: "shipping" } }] });
  expect(see("shipping", edits, renamed)).toMatchObject({ ids: ["menu@left", "orders", "extra"], pills: ["home", "close", "settings"], conflicts: [] });
  const dropped = defineCatalog({ ...app, version: 2, pages: others });
  expect(checkRelease(app, renamed, [{ user: "ana", deltas: edits }]).broken).toEqual([]);
  expect(checkRelease(app, dropped, [{ user: "ana", deltas: edits }]).broken[0]!.conflicts).toHaveLength(2);
  expect(() => defineCatalog({ ...rest, pages: { home: { base: on(["x", "Nope"]) } } })).toThrow(/page "home", base widget "x"/);
  expect(() => defineCatalog({ ...rest, base: on(["a", "Sales"]), pages })).toThrow(/its own base/);
});

it("the save route checks an edit against its page", async () => {
  const store = memoryStore(), handler = createHandler({ catalog: app, store, app: "x", user: () => "ana" });
  const save = async (d: Delta, seen: string | null) => (await handler(new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ delta: d, seen }) }))).status;
  const good = delta("orders", { op: "remove", id: "orders" });
  expect(await save(good, null)).toBe(200);
  expect((await store.list({ app: "x", user: "ana" }))[0]!.page).toBe("orders");
  expect(await save(delta("close", { op: "remove", id: "sales" }), good.id)).toBe(422);
  expect(await save(delta("nope", { op: "remove", id: "sales" }), good.id)).toBe(422);
});
