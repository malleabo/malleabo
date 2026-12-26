import { defineCatalog, propose, type Tree } from "@malleabo/core";
import { expect, it } from "vitest";
import { said } from "../src/clauses.js";
import { interpret, type Answer, type Decider } from "../src/index.js";

const sizes = ["s", "m", "l"] as const;
const catalog = defineCatalog({ version: 1, settings: { period: { about: "time period", values: ["30 days", "7 days"] } }, frame: [{ id: "bar", type: "Sidebar", size: "s", side: "left", props: {} }], widgets: {
  Sidebar: { about: "The menu", sizes: ["s"], sides: ["left", "right"], props: {}, defaults: {} },
  Chart: { about: "Sales per day", sizes, props: {}, defaults: {} }, Reviews: { about: "What customers say", sizes, props: {}, defaults: {} }, Hours: { about: "When people buy", sizes, props: {}, defaults: {} },
} });
const tree = propose(catalog, [], [{ op: "insert", id: "chart", type: "Chart", size: "m" }, { op: "insert", id: "reviews", type: "Reviews" }]);
type Odds = Record<string, number>;
const never: Decider = () => Promise.reject(new Error("asked the model"));
/** Pretends to be a model that isn't sure of much. */
const ask = (text: string, main: Record<string, Odds>, helps = 0.5, more: { tree?: Tree; last?: string[] } = {}) => {
  const pick = (p: Odds): Answer => ({ type: "choice", choice: Object.keys(p).reduce((a, b) => (p[b]! > p[a]! ? b : a)), probabilities: p });
  const decide: Decider = async (_, qs) => Object.fromEntries(Object.entries(qs).map(([k, q]) => [k, q.type === "noul" ? { type: "noul", noul: k === "helps" ? helps : 0 } : pick(main[k] ?? { [["(unsaid)", "(none)", "(absent)", "missing"].find((o) => o in q.criteria) ?? Object.keys(q.criteria).at(-1)!]: 1 })]));
  return interpret({ text, catalog, tree, ...more }, decide);
};

it("undoes and empties the page without a model, and only then", async () => {
  for (const text of ["undo", "Undo that please", "un-do", "oops no, put it back how it was", "wait i didnt mean that, go back one", "pressed enter too early, reverse that", "scratch that", "nah i preferred it the way it was", "Could you restore it to how it looked a minute ago?", "bring back what you just removed", "previous version please"]) expect([text, await interpret({ text, catalog, tree }, never)]).toEqual([text, expect.objectContaining({ kind: "do", undo: true, ops: [] })]);
  for (const text of ["take everything off", "clear the page", "start over", "I want nothing but a blank page"]) expect([text, await interpret({ text, catalog, tree }, never)]).toEqual([text, expect.objectContaining({ kind: "do", ops: [{ op: "remove", id: "chart" }, { op: "remove", id: "reviews" }] })]);
  for (const text of ["put the forecast back", "remove everything but the forecast", "log me out", "clear the forecast", "cancel order 1042", "scratch the forecast", "compare it with the time before", "back to the forecast"]) await expect(interpret({ text, catalog, tree }, never)).rejects.toThrow("asked the model");
});

it("a widget that answers the question settles an unsure model", async () => {
  const torn = { intent: { show: 0.35, other: 0.35, remove: 0.3 }, widget: { Hours: 0.6, missing: 0.4 } };
  expect(await ask("is saturday better than sunday", torn, 0.9)).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Hours" }] });
  expect(await ask("is saturday better than sunday", torn, 0.1)).not.toMatchObject({ kind: "do" });
  expect(await ask("is saturday better than sunday", { ...torn, intent: { other: 0.9, show: 0.1 } }, 0.9)).not.toMatchObject({ kind: "do" });
});

it("a sidebar is never taken away unless they mention it", async () => {
  const heard = { intent: { remove: 0.9 }, target: { bar: 0.9 }, widget: { Sidebar: 0.5 } };
  expect(await ask("not my thing, off with that", heard)).not.toMatchObject({ kind: "do" });
  expect(await ask("off with that sidebar", heard)).toMatchObject({ kind: "do", ops: [{ op: "remove", id: "bar" }] });
});

it("\"make it really big\" is about what they just added", async () => {
  expect(await ask("make it really big so i can read it", { intent: { bigger: 0.9 }, target: { bar: 0.6, "(that)": 0.3 } }, 0.5, { last: ["reviews"] })).toMatchObject({ kind: "do", ops: [{ op: "resize", id: "reviews", size: "l" }] });
});

it("something new arrives in the size they describe", async () => {
  const heard = { intent: { show: 0.9 }, widget: { Hours: 0.9 } };
  expect(await ask("a huge view of when people buy", heard, 0.9)).toMatchObject({ ops: [{ op: "insert", type: "Hours", size: "l" }] });
  expect(said("no need for it to be so big")).not.toBe("bigger");
  expect(said("i want the reviews really big")).toBe("bigger");
  expect((await ask("one big number of when people buy", heard, 0.9))).not.toHaveProperty("ops.0.size");
});

it("enlarging something that isn't there doesn't enlarge something else", async () => {
  expect(await ask("enlarge the busiest times thing", { intent: { bigger: 0.9 }, target: { chart: 0.7, "(absent)": 0.3 }, widget: { Hours: 0.7, Chart: 0.2 } })).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Hours", size: "l" }] });
});

it("shrinking one thing isn't tightening everything", async () => {
  const heard = { intent: { screen: 0.6, smaller: 0.4 }, screen: { compact: 0.95 }, target: { chart: 0.9 }, widget: { Chart: 0.8 } };
  expect(await ask("shrink that graph a bit", heard)).toMatchObject({ kind: "do", ops: [{ op: "resize", id: "chart", size: "s" }] });
  expect(await ask("make everything here smaller", heard)).toMatchObject({ kind: "do", ops: [{ op: "density", value: "compact" }] });
});

it("two readings with the same result are one answer", async () => {
  const out = await ask("a month is too long, i only care for the last seven days", { intent: { show: 0.45, screen: 0.3, other: 0.25 }, widget: { Chart: 0.6 }, target: { chart: 0.7 }, "setting:period": { "7 days": 0.99 } });
  expect(out).toMatchObject({ kind: "do", ops: [{ op: "setting", name: "period", value: "7 days" }] });
});
