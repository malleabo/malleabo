import { describe, expect, it } from "vitest";
import { checkRelease, defineCatalog, memoryStore, propose, resolve, StaleError, type Delta } from "../src/index.js";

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
