import { describe, expect, it } from "vitest";
import { browserStore, checkRelease, defineCatalog, memoryStore, propose, resolve, StaleError, type Delta, type Op } from "../src/index.js";

const list = { about: "Ranked products", sizes: ["m", "l"], defaults: { limit: 5 } } as const;
const v1 = defineCatalog({
  version: 1,
  widgets: {
    Kpi: { about: "One number", sizes: ["s"], props: { metric: ["revenue", "orders"] }, defaults: { metric: "revenue" } },
    TopProducts: { ...list, props: { by: ["revenue", "units"], limit: { min: 3, max: 8 } } },
    LowStock: { about: "Stock list", sizes: ["m"], props: {}, defaults: {} },
  },
});
const v2 = defineCatalog({
  version: 2,
  widgets: {
    Kpi: v1.widgets.Kpi,
    ProductRanking: { ...list, props: { rankBy: ["revenue", "units"], limit: { min: 3, max: 8 } } },
  },
  migrations: [{ to: 2, renameWidget: { TopProducts: "ProductRanking" }, renameProp: { TopProducts: { by: "rankBy" } } }],
});
const deltas: Delta[] = [
  { id: "a", base: 1, why: "Products", ops: [{ op: "insert", id: "top", type: "TopProducts", props: { by: "units" } }] },
  { id: "b", base: 1, why: "Stock", ops: [{ op: "insert", id: "low", type: "LowStock" }] },
  { id: "c", base: 1, why: "By revenue", ops: [{ op: "set", id: "top", prop: "by", value: "revenue" }] },
];

describe("resolve", () => {
  it("replays deltas in order", () => {
    const { tree, conflicts } = resolve(v1, deltas);
    expect(tree.nodes.map((n) => n.id)).toEqual(["top", "low"]);
    expect(tree.nodes[0]!.props.by).toBe("revenue");
    expect(conflicts).toEqual([]);
  });
  it("skips a delta that is switched off", () => {
    expect(resolve(v1, [deltas[0]!, { ...deltas[2]!, off: true }]).tree.nodes[0]!.props.by).toBe("units");
  });
  it("carries edits through a rename and reports a deleted widget", () => {
    const { tree, conflicts } = resolve(v2, deltas);
    expect(tree.nodes).toEqual([{ id: "top", type: "ProductRanking", size: "m", props: { limit: 5, rankBy: "revenue" } }]);
    expect(conflicts.map((c) => c.delta)).toEqual(["b"]);
  });
});

describe("propose", () => {
  it("rejects anything outside the catalog, all or nothing", () => {
    expect(() => propose(v1, deltas, [{ op: "remove", id: "low" }, { op: "insert", id: "x", type: "Script" }])).toThrow(/op 1.*Nothing was applied/);
    expect(() => propose(v1, [], [{ op: "insert", id: "x", type: "constructor" }])).toThrow(/not in version/);
    expect(() => propose(v1, deltas, [{ op: "set", id: "top", prop: "__proto__", value: "x" }])).toThrow(/no prop/);
    expect(() => propose(v1, deltas, [{ op: "set", id: "top", prop: "limit", value: 99 }])).toThrow(/3 to 8/);
  });
  it("moves a widget", () => {
    expect(propose(v1, deltas, [{ op: "move", id: "low", after: "start" }]).nodes[0]!.id).toBe("low");
  });
});

it("checkRelease names the users a release would break", () => {
  const report = checkRelease(v1, v2, [{ user: "ana", deltas }, { user: "bo", deltas: [deltas[0]!] }]);
  expect(report.users).toBe(2);
  expect(report.broken.map((b) => b.user)).toEqual(["ana"]);
});

it("a widget's own size and title are separate from its size and title on the screen", () => {
  const berths = defineCatalog({ version: 1, widgets: { Berths: { about: "Berths", sizes: ["s", "l"], props: { size: ["small", "large"], title: ["Mr", "Ms"] }, defaults: { size: "small" } } } });
  const { nodes } = propose(berths, [], [{ op: "insert", id: "b", type: "Berths" }, { op: "set", id: "b", prop: "size", value: "large" }, { op: "resize", id: "b", size: "l" }, { op: "set", id: "b", prop: "title", value: "Ms" }]);
  expect(nodes).toEqual([{ id: "b", type: "Berths", size: "l", props: { size: "large", title: "Ms" } }]);
  expect(() => propose(berths, [], [{ op: "insert", id: "b", type: "Berths" }, { op: "resize", id: "b", size: "m" }])).toThrow(/sizes: s, l/);
  expect(() => propose(v1, deltas, [{ op: "set", id: "top", prop: "size", value: "l" }])).toThrow(/no prop "size"/);
});

it("sets aside saved ops that no server checked", () => {
  const ops = [null, 7, { op: "explode" }, { op: "insert" }, { op: "insert", id: "x", type: "Script" }, { op: "insert", id: "k", type: "Kpi", props: "abc" },
    { op: "insert", id: "k", type: "Kpi", props: JSON.parse('{"__proto__":{"a":1}}') }, { op: "set", id: "top", prop: "limit", value: 9e9 }, { op: "move" }, { op: "remove", id: "nope" }] as unknown as Op[];
  const { tree, conflicts } = resolve(v1, [deltas[0]!, { id: "bad", base: 1, why: "?", ops }]);
  expect(tree).toEqual(resolve(v1, [deltas[0]!]).tree);
  expect(conflicts).toHaveLength(ops.length);
});

it("browserStore keeps each user's deltas in the browser and refuses a stale write", async () => {
  const saved = new Map<string, string>(), tab = () => browserStore({ getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v) });
  const ana = { app: "shop", user: "ana" }, bo = { app: "shop", user: "bo" };
  await tab().append(ana, deltas[0]!, null);
  await tab().append(ana, deltas[1]!, "a");
  await tab().append(bo, deltas[2]!, null);
  await expect(tab().append(ana, deltas[2]!, "a")).rejects.toThrow(StaleError); // another tab saved "b"
  await tab().setOff(ana, "a", true);
  expect((await tab().list(ana)).map((d) => [d.id, d.off])).toEqual([["a", true], ["b", undefined]]);
  await tab().undo(ana);
  expect(await tab().list(ana)).toHaveLength(1);
  expect(await tab().list(bo)).toEqual([deltas[2]]);
});

it("memoryStore refuses a stale write", async () => {
  const store = memoryStore(), key = { app: "shop", user: "ana" };
  await store.append(key, deltas[0]!, null);
  await expect(store.append(key, deltas[1]!, null)).rejects.toThrow(StaleError);
  expect(await store.list(key)).toHaveLength(1);
  // Another device undoes "a" and saves "b": same count, different history.
  await store.undo(key);
  await store.append(key, deltas[1]!, null);
  await expect(store.append(key, deltas[2]!, "a")).rejects.toThrow(StaleError);
  await store.append(key, deltas[2]!, "b");
});
