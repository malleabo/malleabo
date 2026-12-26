import { defineCatalog, openPage, resolve } from "@malleabo/core";
import { expect, it } from "vitest";
import { interpret, type Answer, type Decider } from "../src/index.js";
import { respell } from "../src/pages.js";

const widget = (about: string) => ({ about, sizes: ["s", "m", "l"] as const, props: {}, defaults: {} });
const page = (about: string, more = {}) => ({ about, base: { density: "comfortable" as const, nodes: [{ id: "goal", type: "Goal", size: "m" as const, props: {} }, { id: "map", type: "BoatMap", size: "m" as const, props: {} }] }, ...more });
const all = defineCatalog({
  version: 1,
  widgets: { Goal: widget("The goal of this month"), BoatMap: widget("Where the boats are") },
  pages: { harbour: page("Boats and pontoons"), accounts: page("Fees and fuel"), boatyard: page("The hoist", { pill: "optional" }) },
});
type Odds = Record<string, number>;
/** Pretends to be the model: the main questions, and the ones about the menu. */
const ask = async (text: string, main: Record<string, Odds>, menu: Odds, where: Odds, on = "harbour") => {
  const catalog = openPage(all, on), tree = resolve(catalog, []).tree, seen: unknown[] = [];
  const pick = (p: Odds): Answer => ({ type: "choice", choice: Object.keys(p).reduce((a, b) => (p[b]! > p[a]! ? b : a)), probabilities: p });
  const decide: Decider = async (state, qs) => {
    if (qs.menu) seen.push(state);
    return Object.fromEntries(Object.entries(qs).map(([k, q]) => {
      if (q.type === "noul") return [k, { type: "noul", noul: k === "helps" ? 0.9 : 0 }];
      const odds = k === "menu" ? menu : k === "where" ? where : main[k];
      return [k, pick(odds ?? { [["(unsaid)", "(none)", "(absent)", "missing"].find((o) => o in q.criteria) ?? Object.keys(q.criteria).at(-1)!]: 1 })];
    }));
  };
  return { out: await interpret({ text, catalog, tree }, decide), seen };
};

it("hears a page by what it is for, when the main answers are torn", async () => {
  const { out, seen } = await ask("where do i go to see who still owes us", { intent: { go: 0.3, order: 0.3, show: 0.4 }, page: { "(none)": 0.8, accounts: 0.2 } }, { go: 0.9, other: 0.1 }, { accounts: 0.9, "(none)": 0.1 });
  expect(out).toMatchObject({ kind: "do", go: "accounts" });
  expect(seen).toEqual([{ request: "where do i go to see who still owes us" }]);
});

it("one page for two things to do there", async () => {
  for (const text of ["where do i go to pay and refuel", "where do i go to pack and send stuff"]) {
    const { out, seen } = await ask(text, { intent: { go: 1 } }, { go: 1 }, { accounts: 1 });
    expect(out).toMatchObject({ kind: "do", go: "accounts" });
    expect(out).not.toHaveProperty("unsure");
    expect(seen).toEqual([{ request: text }]);
  }
});

it("a widget by its name, on this page", async () => {
  const never: Decider = () => Promise.reject(new Error("asked the model")), catalog = openPage(all, "harbour"), tree = { ...resolve(catalog, []).tree, nodes: [] };
  for (const text of ["put the boat map on this page as well", "boat map on here too please"]) expect(await interpret({ text, catalog, tree }, never)).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "BoatMap" }] });
});

it("adding to the menu isn't sorting it", async () => {
  const { out } = await ask("can i have the boatyard page in the menu on the left", { intent: { order: 0.8, pin: 0.2 } }, { pin: 0.9, order: 0.1 }, { harbour: 1 });
  expect(out).toMatchObject({ kind: "do", ops: [{ op: "pin", page: "boatyard" }] });
});

it("\"this page\" is the one that is open", async () => {
  const { out } = await ask("take this page off the list on the left", { intent: { unpin: 1 } }, { unpin: 1 }, { harbour: 0.8, "(none)": 0.2 }, "accounts");
  expect(out).toMatchObject({ kind: "do", ops: [{ op: "unpin", page: "accounts" }] });
});

it("moving a widget to the top isn't about the menu", async () => {
  for (const text of ["move that boat map up to the top", "that boat map has to go to the top of the page"])
    expect((await ask(text, { intent: { first: 0.5, order: 0.5 }, target: { map: 1 }, widget: { BoatMap: 1 } }, { order: 1 }, { harbour: 1 })).out).toMatchObject({ kind: "do", ops: [{ op: "move", id: "map", after: "start" }] });
});

it("\"all\" only means every page if they say so", async () => {
  const { out } = await ask("my sister does all the fees now, so that one can go from my side panel", { intent: { unpin: 1 } }, { unpin: 1 }, { accounts: 0.9, harbour: 0.1 });
  expect(out).toMatchObject({ kind: "do", ops: [{ op: "unpin", page: "accounts" }] });
  const every = await ask("i want every single page gone from the menu", { intent: { unpin: 1 } }, { unpin: 1 }, { "(none)": 1 });
  expect(every.out).toMatchObject({ kind: "do", ops: [{ page: "harbour" }, { page: "accounts" }] });
});

it("one page and one end of the menu leave nothing to guess", async () => {
  const { out } = await ask("I'd rather have Harbour as the very last tab", { intent: { order: 1 }, moved: { "(none)": 1 }, spot: { "(unsaid)": 1 } }, { order: 1 }, { harbour: 1 });
  expect(out).toMatchObject({ kind: "do", ops: [{ op: "pin", page: "accounts", after: "start" }] });
});

it("opens a page by a misspelled name without the model", async () => {
  const never: Decider = () => Promise.reject(new Error("asked the model")), catalog = openPage(all, "harbour"), tree = resolve(catalog, []).tree;
  for (const text of ["acounts", "go to accuonts", "back to boat yard pls", "boatyrad"]) expect(await interpret({ text, catalog, tree }, never)).toMatchObject({ kind: "do", go: text.startsWith("b") ? "boatyard" : "accounts" });
});

it("only corrects what looks like a slip", () => {
  const fix = (text: string) => respell(text, ["Overview", "Orders", "Stock", "Month end", "Figures", "Wholesale"], (w) => w === "order");
  for (const text of ["stick it in", "the order list", "borders", "figured it out", "wholesaler", "what is stuck", "month-end", "overviews"]) expect(fix(text)).toBe(text);
  expect(fix("oders, then monthend and the wholesail page")).toBe("Orders, then Month end and the Wholesale page");
});
