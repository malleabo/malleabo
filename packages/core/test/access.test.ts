import { expect, it } from "vitest";
import { createHandler, httpAccess, httpStore } from "../src/http.js";
import { defineAccess, defineCatalog, memoryStore, propose, resolve, restrict, type Delta, type Grants, type Op } from "../src/index.js";

const metric = ["revenue", "orders", "visits"];
const catalog = defineCatalog({
  version: 2,
  widgets: {
    Kpi: { about: "One number", sizes: ["s", "m"], props: { metric, days: [7, 30] }, defaults: { metric: "revenue", days: 30 } },
    Orders: { about: "Orders", sizes: ["m"], props: { limit: { min: 3, max: 20 } }, defaults: { limit: 10 } },
    Payroll: { about: "Salaries", sizes: ["m"], props: { note: { maxLength: 20 } }, defaults: {} },
  },
  migrations: [{ to: 2, renameWidget: { Salaries: "Payroll" } }],
  base: { density: "comfortable", nodes: [
    { id: "pay", type: "Payroll", size: "m", props: {} },
    { id: "money", type: "Kpi", size: "s", props: { metric: "revenue", days: 30 } },
    { id: "orders", type: "Orders", size: "m", props: { limit: 10 } },
  ] },
});
type User = { role: "boss" | "packer" };
const access = defineAccess<User>(catalog, ({ role }) => ({
  Kpi: { metric: role === "packer" ? ["orders", "visits"] : true },
  Orders: role === "packer" ? { limit: { min: 3, max: 10 } } : true,
  Payroll: role === "boss",
}));
const packer: User = { role: "packer" }, boss: User = { role: "boss" };
const mine = restrict(catalog, access.manifest(packer));
const ids = (c: typeof catalog, deltas: Delta[] = []) => resolve(c, deltas).tree.nodes.map((n) => n.id);
const save = (id: string, ...ops: Op[]): Delta => ({ id, base: 2, why: id, ops });

it("the manifest lists only what the user may have", () => {
  expect(access.manifest(packer)).toEqual({ Kpi: { metric: ["orders", "visits"] }, Orders: { limit: { min: 3, max: 10 } } });
  expect(access.manifest(boss)).toEqual({ Kpi: true, Orders: true, Payroll: true });
  expect(JSON.stringify(mine.widgets)).not.toMatch(/Payroll|Salaries|revenue/); // this goes into prompts
});

it("the starting screen leaves out what the user may not have", () => {
  expect(ids(mine)).toEqual(["orders"]);
  expect(mine.base!.nodes.map((n) => n.id)).toEqual(["orders"]);
  expect(ids(restrict(catalog, access.manifest(boss)))).toEqual(["pay", "money", "orders"]);
  expect(ids(restrict(catalog, {}))).toEqual([]);
  expect(ids({ ...mine })).toEqual(["orders"]); // a copy loses the link to the full catalog, not the limits
});

it("saved edits around a hidden widget still work, and nothing is lost when access returns", () => {
  const deltas = [save("a", { op: "insert", id: "pay2", type: "Payroll" }), save("b", { op: "insert", id: "v", type: "Kpi", props: { metric: "visits" }, after: "pay2" }), save("c", { op: "move", id: "orders", after: "pay" })];
  const { tree, conflicts } = resolve(mine, deltas);
  expect(tree.nodes.map((n) => n.id)).toEqual(["orders", "v"]);
  expect(conflicts).toEqual([{ delta: "a", op: 0, message: 'widget "Payroll" isn\'t available to you' }]);
  expect(ids(catalog, deltas)).toEqual(["pay", "orders", "money", "pay2", "v"]);
});

it("refuses to add, change or place next to what the user may not have", () => {
  const no = (op: Op) => expect(() => propose(mine, [], [op])).toThrow();
  no({ op: "insert", id: "x", type: "Payroll" });
  no({ op: "insert", id: "x", type: "Kpi", props: { metric: "revenue" } });
  no({ op: "set", id: "orders", prop: "limit", value: 20 });
  no({ op: "set", id: "money", prop: "metric", value: "orders" });
  no({ op: "remove", id: "pay" });
  no({ op: "move", id: "orders", after: "pay" });
  no({ op: "insert", id: "x", type: "Orders", after: "money" });
  expect(propose(mine, [], [{ op: "move", id: "orders", after: "start" }]).nodes.map((n) => n.id)).toEqual(["orders"]);
});

it("a widget added without naming a limited value gets one the user may have, now and on replay", () => {
  const op: Op = { op: "insert", id: "k", type: "Kpi" };
  expect(propose(mine, [], [op]).nodes.at(-1)!.props).toEqual({ metric: "orders", days: 30 });
  expect(resolve(mine, [save("a", op)]).tree.nodes.at(-1)!.props).toEqual({ metric: "orders", days: 30 });
});

it("old edits follow a rename before access is checked", () => {
  const old: Delta = { id: "old", base: 1, why: "x", ops: [{ op: "insert", id: "s", type: "Salaries" }] };
  expect(ids(mine, [old])).toEqual(["orders"]);
  expect(ids(catalog, [old])).toContain("s");
});

it("restricting twice only ever narrows", () => {
  expect(Object.keys(restrict(mine, { Payroll: true, Kpi: true }).widgets)).toEqual(["Kpi"]);
  expect(restrict(mine, { Kpi: true }).widgets.Kpi!.props.metric).toEqual(["orders", "visits"]);
  expect(ids(restrict(mine, { Payroll: true, Kpi: true }))).toEqual([]);
});

it("a manifest that makes no sense allows less, never more", () => {
  const odd = (g: unknown) => Object.keys(restrict(catalog, g as Grants).widgets);
  for (const g of [null, undefined, [], "all", 7, { Kpi: false }, { Kpi: null }, { Kpi: "yes" }, { Kpi: { metric: null } }, { Kpi: { metric: [] } }, { Kpi: { metric: ["profit"] } }, { Kpi: { colour: ["red"] } }, { Kpi: { metric: { min: 1, max: 2 } } },
    { Orders: { limit: [3] } }, { Orders: { limit: 5 } }, { Orders: { limit: { min: 15, max: 5 } } }, { Orders: { limit: { min: "a", max: "b" } } }, { Payroll: { note: ["x"] } }, { constructor: true }, { Gone: true }])
    expect(odd(g), JSON.stringify(g)).toEqual([]);
  expect(odd({ Kpi: { metric: true }, Gone: true })).toEqual(["Kpi"]);
});

it("allows() guards data, and refuses when anything is missing or unknown", () => {
  expect(access.allows(packer, "Kpi", { metric: "orders", days: 7 })).toBe(true);
  expect(access.allows(packer, "Kpi", { metric: "revenue" })).toBe(false);
  expect(access.allows(packer, "Kpi", { days: 7 })).toBe(false); // the limited prop was not named
  expect(access.allows(packer, "Kpi", { metric: undefined })).toBe(false);
  expect(access.allows(packer, "Kpi", { metric: ["orders", "revenue"] })).toBe(false);
  expect(access.allows(packer, "Orders", { limit: 11 })).toBe(false);
  expect(access.allows(packer, "Payroll")).toBe(false);
  expect(access.allows(boss, "Payroll")).toBe(true);
  for (const name of ["Nope", "constructor", "__proto__", ""]) expect(access.allows(boss, name)).toBe(false);
  expect(access.allows(boss, "Kpi", { metric: "profit" })).toBe(false);
  expect(access.allows(boss, "Kpi", { sql: "drop table" })).toBe(false);
});

it("a misspelled rule throws instead of allowing too much", () => {
  const rule = (r: unknown) => () => defineAccess(catalog, () => r as never).manifest({});
  expect(rule({ Payrol: false })).toThrow(/no widget "Payrol"/);
  expect(rule({ Kpi: { metrc: ["orders"] } })).toThrow(/no prop "metrc"/);
  expect(rule({ Kpi: { metric: ["order"] } })).toThrow(/can't be order/);
  expect(rule({ Orders: { limit: { min: 1, max: 5 } } })).toThrow(/can't be 1/);
  expect(rule({ Payroll: { note: ["x"] } })).toThrow(/free text/);
  expect(rule({ Kpi: { metric: false } })).toThrow();
  expect(rule({ Kpi: { days: "all" } })).toThrow();
});

it("the route sends the manifest and holds saves to it", async () => {
  let user: User = packer, fail = false;
  const db = memoryStore();
  const handle = createHandler({ catalog, store: db, app: "shop", user: () => "ana", access: () => { if (fail) throw new Error("roles are down"); return access.manifest(user); } });
  const send = (async (url: string, init?: RequestInit) => handle(new Request(url, init))) as typeof fetch;
  const url = "https://shop.test/api/malleabo", store = httpStore(url, send), key = { app: "shop", user: "x" };
  expect(await httpAccess(url, send)()).toEqual(access.manifest(packer));
  expect(await httpAccess(url + "?tenant=1", send)()).toEqual(access.manifest(packer));
  const add = save("a", { op: "insert", id: "p", type: "Payroll" });
  await expect(store.append(key, add, null)).rejects.toThrow(/"Payroll" is not in/);
  user = boss;
  await store.append(key, add, null);
  fail = true;
  await expect(store.append(key, save("b", { op: "density", value: "compact" }), "a")).rejects.toThrow(/roles are down/); // a server error, not "you can't"
  const out = createHandler({ catalog, store: db, app: "shop", user: () => null, access: () => access.manifest(boss) });
  expect((await out(new Request(url + "?access=1"))).status).toBe(401);
  const open = createHandler({ catalog, store: db, app: "shop", user: () => "ana" });
  await expect(httpAccess(url, (async (u: string, i?: RequestInit) => open(new Request(u, i))) as typeof fetch)()).rejects.toThrow(/no access rules/);
});
