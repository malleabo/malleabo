import { expect, it, vi } from "vitest";
import { defineAccess, defineCatalog, propose, restrict, type Catalog, type Tree } from "@malleabo/core";
import { clef, createAskHandler, httpAsk, interpret, questions, readAnswers, type Answer, type Decider, type Question } from "../src/index.js";

const catalog = defineCatalog({
  version: 3,
  widgets: {
    Kpi: { name: "Key number", about: "One number", sizes: ["s", "m"], props: { metric: ["revenue", "orders", "visits"], days: [7, 30] }, defaults: { metric: "revenue", days: 30 } },
    Trend: { about: "A number per day", sizes: ["m", "l"], props: { metric: ["revenue", "orders", "visits"], style: ["line", "bar"] }, defaults: { metric: "revenue", style: "line" } },
    Orders: { about: "Recent orders", sizes: ["m"], props: { status: ["all", "unpaid"], limit: { min: 3, max: 20 } }, defaults: { status: "all", limit: 5 } },
    LowStock: { about: "Items running out", sizes: ["m"], props: { note: { maxLength: 20 } }, defaults: {} },
  },
  base: { density: "comfortable", nodes: [
    { id: "rev", type: "Kpi", size: "s", props: { metric: "revenue", days: 30 } },
    { id: "revs", type: "Trend", size: "m", props: { metric: "revenue", style: "line" } },
    { id: "orders", type: "Orders", size: "m", props: { status: "all", limit: 5 } },
  ] },
});
const tree = catalog.base!;

/** A stand-in for the model: picks these options for this text, and says "not mentioned" to the rest. */
type Script = Record<string, Record<string, string | Record<string, number> | number>>;
const scripted = (script: Script) => {
  const asked: Record<string, Question>[] = [];
  const decide: Decider = async (state, qs) => {
    asked.push(qs);
    const picks = script[(state as { request: string }).request] ?? {}, out: Record<string, Answer> = {};
    for (const [key, q] of Object.entries(qs)) {
      const pick = picks[key];
      if (q.type === "noul") out[key] = { type: "noul", noul: typeof pick === "number" ? pick : 0.05 };
      else {
        const fallback = ["(unsaid)", "(absent)", "missing", "other"].find((o) => o in q.criteria) ?? Object.keys(q.criteria)[0]!;
        const probabilities = typeof pick === "object" ? pick : { [typeof pick === "string" ? pick : fallback]: 0.95 };
        out[key] = { type: "choice", choice: Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]![0], probabilities };
      }
    }
    return readAnswers({ answers: out }, qs);
  };
  return { decide, asked };
};
const run = (text: string, picks: Script[string], more: { catalog?: Catalog; tree?: Tree; last?: string[]; script?: Script } = {}) =>
  interpret({ text, catalog: more.catalog ?? catalog, tree: more.tree ?? tree, last: more.last ?? [] }, scripted({ [text]: picks, ...more.script }).decide);

it("adds a widget, with the value listed as its own option", async () => {
  const out = await run("how many visits", { intent: "show", widget: "Kpi: visits" });
  expect(out).toMatchObject({ kind: "do", label: "Show Key number, visits", ops: [{ op: "insert", id: "kpi-visits", type: "Kpi", props: { metric: "visits" } }] });
});

it("changes the widget that is there instead of adding another", async () => {
  expect(await run("last 12 unpaid", { intent: "show", widget: "Orders: unpaid", target: "orders", "Orders.limit": "12" })).toMatchObject({ kind: "do", ops: [{ op: "set", id: "orders", prop: "status", value: "unpaid" }, { op: "set", id: "orders", prop: "limit", value: 12 }] });
  expect(await run("show revenue", { intent: "show", widget: "Kpi: revenue", target: "rev" })).toMatchObject({ kind: "same" });
});

it("a number and a chart of the same thing are one answer, not a tie", async () => {
  const out = await run("visits", { intent: "show", widget: { "Kpi: visits": 0.35, "Trend: visits": 0.3, "Kpi: orders": 0.1 } });
  expect(out).toMatchObject({ kind: "do", ops: [{ type: "Kpi", props: { metric: "visits" } }] });
});

it("moves, resizes and removes what is on the screen", async () => {
  expect(await run("x", { intent: "remove", target: "revs" })).toMatchObject({ ops: [{ op: "remove", id: "revs" }] });
  expect(await run("x", { intent: "first", target: "orders" })).toMatchObject({ ops: [{ op: "move", id: "orders", after: "start" }] });
  expect(await run("x", { intent: "last", target: "orders" })).toMatchObject({ kind: "same" });
  expect(await run("x", { intent: "bigger", target: "rev" })).toMatchObject({ ops: [{ op: "set", id: "rev", prop: "size", value: "m" }] });
  expect(await run("x", { intent: "bigger", target: "orders" })).toMatchObject({ kind: "same" }); // only comes in one size
  expect(await run("x", { intent: "remove", target: "(absent)" })).toMatchObject({ kind: "cant" });
});

it("\"that\" means the last thing touched", async () => {
  expect(await run("drop that", { intent: "remove", target: "(that)" }, { last: ["revs"] })).toMatchObject({ ops: [{ op: "remove", id: "revs" }] });
  expect(await run("make it bars", { intent: "show", target: "(that)", "Trend.style": "bar" }, { last: ["revs"] })).toMatchObject({ kind: "do", ops: [{ op: "set", id: "revs", prop: "style", value: "bar" }] });
  expect((await run("drop that", { intent: "remove", target: "(that)" })).kind).toBe("cant"); // nothing was touched, so it won't guess
  expect((await run("drop that", { intent: "remove", target: "(that)" }, { last: ["gone"] })).kind).toBe("cant");
});

it("changes the whole screen", async () => {
  expect(await run("x", { intent: "screen", screen: "compact" })).toMatchObject({ ops: [{ op: "density", value: "compact" }] });
  expect(await run("x", { intent: "screen", screen: "undo" })).toMatchObject({ kind: "do", undo: true, ops: [] });
  const wiped = await run("x", { intent: "screen", screen: "clear" });
  expect(wiped.kind === "do" && propose(catalog, [], wiped.ops).nodes).toEqual([]);
});

it("offers guesses when it isn't sure, and declines when it has no idea", async () => {
  const out = await run("the thing", { intent: { show: 0.5, remove: 0.45 }, widget: { "Kpi: visits": 0.5, missing: 0.3 }, target: { rev: 0.7, orders: 0.2 } });
  expect(out.kind).toBe("ask");
  expect(out.kind === "ask" && out.options.map((o) => o.label)).toEqual(["Remove Key number, revenue", "Show Key number, visits"]);
  expect(await run("poem", { intent: "other" })).toEqual({ kind: "cant", reason: "off-topic" });
  expect(await run("the weather", { intent: "show", widget: "missing" })).toEqual({ kind: "cant", reason: "missing" });
});

it("does every part of a longer request, and says which part wasn't clear", async () => {
  const text = "show low stock, drop the orders and juggle";
  const out = await run(text, { several: 0.9 }, { script: { "show low stock": { intent: "show", widget: "LowStock" }, "drop the orders": { intent: "remove", target: "orders" }, juggle: { intent: "other" } } });
  expect(out).toMatchObject({ kind: "do", label: "Show low stock. Remove orders", unsure: ["juggle"], ops: [{ op: "insert", id: "low-stock" }, { op: "remove", id: "orders" }] });
});

it("two parts that make the same change don't clash", async () => {
  const out = await run("low stock and low stock", { several: 0.9 }, { script: { "low stock": { intent: "show", widget: "LowStock" } } });
  expect(out).toMatchObject({ ops: [{ op: "insert", id: "low-stock" }] });
});

it("an \"and\" inside one thing isn't split up", async () => {
  expect(await run("profit and loss", { intent: "show", widget: "Kpi: revenue", several: 0.8 }, { tree: { ...tree, nodes: [] } })).toMatchObject({ kind: "do", ops: [{ op: "insert", id: "kpi-revenue" }] });
});

it("finds every widget a request covers, but never takes that to mean all of them", async () => {
  const ask = { intent: "remove", target: { rev: 0.32, revs: 0.35 }, several: 0.6 };
  expect(await run("hide the money", { ...ask, rev: 0.9, revs: 0.8, orders: 0.1 })).toMatchObject({ kind: "do", ops: [{ op: "remove", id: "rev" }, { op: "remove", id: "revs" }] });
  expect((await run("hide the money", { ...ask, rev: 0.9, revs: 0.8, orders: 0.7 })).kind).toBe("ask");
});

it("never offers, or even mentions, what the user may not have", async () => {
  const mine = restrict(catalog, { Kpi: { metric: ["orders", "visits"] }, LowStock: true }), mineTree = mine.base!;
  const { decide, asked } = scripted({ x: { intent: "show", widget: "Kpi" } });
  const out = await interpret({ text: "x", catalog: mine, tree: mineTree }, decide);
  expect(JSON.stringify(asked)).not.toMatch(/revenue|Trend|Recent orders/i);
  expect(out).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Kpi" }] });
  expect(out.kind === "do" && propose(mine, [], out.ops, mineTree).nodes.at(-1)!.props.metric).toBe("orders");
});

it("asked for a value that isn't in the list, it doesn't quietly show another", async () => {
  expect(await run("trend as a pie", { intent: "show", widget: "Trend: visits", "Trend.style": "(other)" })).toEqual({ kind: "cant", reason: "missing" });
});

it("only offers numbers that were typed and that fit", () => {
  const limit = (text: string) => { const q = questions({ text, catalog, tree })["Orders.limit"]; return q?.type === "choice" ? Object.keys(q.criteria) : undefined; };
  expect(limit("last 10 orders")).toEqual(["10", "(unsaid)"]);
  expect(limit("last ten orders")).toEqual(["10", "(unsaid)"]);
  expect(limit("last 500 orders")).toBeUndefined();
  expect(limit("orders")).toBeUndefined();
  expect(questions({ text: "x", catalog, tree })["LowStock.note"]).toBeUndefined();
});

it("works on an empty screen, and with ids that are taken", async () => {
  const empty: Tree = { density: "comfortable", nodes: [] };
  expect(questions({ text: "x", catalog, tree: empty }).target).toBeUndefined();
  expect(await run("x", { intent: "remove" }, { tree: empty })).toMatchObject({ kind: "cant" });
  const taken: Tree = { ...tree, nodes: [{ id: "kpi-visits", type: "Orders", size: "m", props: { status: "all", limit: 5 } }] };
  expect(await run("x", { intent: "show", widget: "Kpi: visits" }, { tree: taken })).toMatchObject({ ops: [{ id: "kpi-visits-2" }] });
});

it("rejects a reply that doesn't answer the questions", async () => {
  const q: Record<string, Question> = { a: { type: "choice", instructions: "?", criteria: { yes: "", no: "" } } };
  for (const bad of [null, {}, { answers: null }, { answers: {} }, { answers: { a: { choice: "maybe", probabilities: { maybe: 1 } } } }, { answers: { a: { choice: "constructor", probabilities: {} } } }, { answers: { a: { choice: "yes" } } }]) expect(() => readAnswers(bad, q)).toThrow(/didn't answer "a"/);
  expect(readAnswers({ result: { answers: { a: { choice: "yes", probabilities: { yes: 0.9, no: "x", other: 1 } } } } }, q)).toEqual({ a: { type: "choice", choice: "yes", probabilities: { yes: 0.9 } } });
  const run = vi.fn(async () => ({ answers: { a: { choice: "no", probabilities: { no: 1 } } } }));
  await clef({ run })("state", q);
  expect(run).toHaveBeenCalledWith("@cf/cloudflare/clef-flash", { model: "clef-flash", state: "state", questions: q });
});

it("the route holds to the user's access, and turns away what it should", async () => {
  type User = { role: string };
  const access = defineAccess<User>(catalog, ({ role }) => ({ LowStock: true, Kpi: role === "boss" }));
  let who: string | null = "ana", ok = true, role = "packer";
  const { decide, asked } = scripted({ "show sales": { intent: "show", widget: "Kpi: revenue" }, "low stock": { intent: "show", widget: "LowStock" } });
  const broken = vi.spyOn(console, "error").mockImplementation(() => {});
  const handle = createAskHandler({ catalog, decide, user: () => who, access: () => access.manifest({ role }), allow: () => ok });
  const send = (async (url: string, init?: RequestInit) => handle(new Request(url, init))) as typeof fetch, ask = httpAsk("https://shop.test/ask", send);
  const input = { text: "low stock", deltas: [], last: [], version: 3 };
  expect(await ask(input)).toMatchObject({ kind: "do", ops: [{ type: "LowStock" }] });
  expect(JSON.stringify(asked)).not.toMatch(/Key number|Trend/);
  await expect(ask({ ...input, text: "show sales" })).rejects.toThrow(/didn't go through/); // the stand-in insists on a widget it wasn't offered
  role = "boss";
  expect(await ask({ ...input, text: "show sales" })).toEqual({ kind: "same", label: "Show Key number, revenue" }); // it's on the starting screen, and now they may see it
  const status = async (body: unknown, type = "application/json") => (await handle(new Request("https://shop.test/ask", { method: "POST", headers: { "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) }))).status;
  for (const bad of ["nope", "null", { ...input, text: " " }, { ...input, text: "x".repeat(501) }, { ...input, deltas: {} }, { ...input, deltas: [{ id: "a" }] }, { ...input, last: [1] }, { ...input, version: "3" }]) expect(await status(bad)).toBe(400);
  expect(await status(input, "text/plain")).toBe(415);
  expect(await status({ ...input, version: 2 })).toBe(422);
  const before = asked.length;
  ok = false;
  expect(await status(input)).toBe(429);
  who = null;
  expect(await status(input)).toBe(401);
  expect(asked.length).toBe(before); // nothing was spent on them
  broken.mockRestore();
});
