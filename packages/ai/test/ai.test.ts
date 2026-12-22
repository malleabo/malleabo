import { expect, it, vi } from "vitest";
import { defineAccess, defineCatalog, propose, restrict, type Catalog, type Tree } from "@malleabo/core";
import { clef, createAskHandler, describeState, httpAsk, interpret, matchWords, questions, readAnswers, type Answer, type Decider, type Question } from "../src/index.js";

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
  expect(await run("x", { intent: "bigger", target: "rev" })).toMatchObject({ ops: [{ op: "resize", id: "rev", size: "m" }] });
  expect(await run("x", { intent: "bigger", target: "orders" })).toMatchObject({ kind: "same" }); // only comes in one size
  expect(await run("x", { intent: "remove", target: "(absent)" })).toMatchObject({ kind: "cant" });
});

it("\"that\" means the last thing touched", async () => {
  expect(await run("drop that", { intent: "remove", target: "(that)" }, { last: ["revs"] })).toMatchObject({ ops: [{ op: "remove", id: "revs" }] });
  expect(await run("make it bars", { intent: "show", target: "(that)", "Trend.style": "bar" }, { last: ["revs"] })).toMatchObject({ kind: "do", ops: [{ op: "set", id: "revs", prop: "style", value: "bar" }] });
  // Nothing was touched, so it asks which one.
  for (const last of [[], ["gone"]])
    expect(await run("drop that", { intent: "remove", target: "(that)" }, { last })).toMatchObject({ kind: "ask", options: [{ ops: [{ op: "remove", id: "rev" }] }, { ops: [{ id: "revs" }] }, { ops: [{ id: "orders" }] }] });
});

it("putting something first that isn't on the screen adds it there", async () => {
  const picks = { intent: "first", widget: "Orders: unpaid" }, empty: Tree = { density: "comfortable", nodes: [] };
  const added = { kind: "do", label: "Show orders, unpaid at the top", ops: [{ op: "insert", type: "Orders", props: { status: "unpaid" }, after: "start" }] };
  expect(await run("unpaid orders first", picks, { tree: empty })).toMatchObject(added);
  expect(await run("unpaid orders first", picks, { tree: { ...tree, nodes: tree.nodes.slice(0, 2) } })).toMatchObject(added);
  expect(await run("big trend", { intent: "bigger", widget: "Trend: visits" }, { tree: empty })).toMatchObject({ ops: [{ op: "insert", type: "Trend", size: "l" }] });
  const top = { text: "stock", catalog, tree, place: "start" as const };
  expect(await interpret(top, scripted({ stock: { intent: "show", widget: "LowStock" } }).decide)).toMatchObject({ ops: [{ op: "insert", id: "low-stock", after: "start" }] });
  expect(await interpret(top, scripted({ stock: { intent: "last", widget: "LowStock" } }).decide)).toMatchObject({ ops: [{ op: "insert", id: "low-stock" }] });
  expect(await run("hide stock", { intent: "remove", widget: "LowStock" })).toEqual({ kind: "cant", reason: "absent" });
  expect(await run("payroll first", { intent: "first" }, { tree: empty })).toEqual({ kind: "cant", reason: "missing" });
});

it("moves and filters in one go", async () => {
  expect(await run("unpaid orders at the top", { intent: "first", target: "orders", widget: "Orders: unpaid" })).toMatchObject({ kind: "do", ops: [{ op: "set", id: "orders", prop: "status", value: "unpaid" }, { op: "move", id: "orders", after: "start" }] });
  expect(await run("orders at the top", { intent: "first", target: "orders", widget: "Orders" })).toMatchObject({ ops: [{ op: "move", id: "orders", after: "start" }] });
  expect(await run("hide unpaid orders", { intent: "remove", target: "orders", widget: "Orders: unpaid" })).toMatchObject({ ops: [{ op: "remove", id: "orders" }] });
});

it("asks which one when two widgets fit about as well", async () => {
  expect(await run("remove revenue", { intent: "remove", target: { rev: 0.5, revs: 0.45 } })).toMatchObject({ kind: "ask", options: [{ ops: [{ id: "rev" }] }, { ops: [{ id: "revs" }] }] });
  expect(await run("remove revenue", { intent: "remove", target: { rev: 0.7, revs: 0.25 } })).toMatchObject({ kind: "do", ops: [{ id: "rev" }] });
  // Both fit, but it isn't clear that they meant both.
  expect(await run("remove revenue", { intent: "remove", target: { rev: 0.5, revs: 0.45 }, rev: 0.9, revs: 0.9 })).toMatchObject({ kind: "ask", options: [{ ops: [{ id: "rev" }, { id: "revs" }] }, { ops: [{ id: "rev" }] }, { ops: [{ id: "revs" }] }] });
});

it("sets things for the whole page, alone or along with a widget", async () => {
  const themed = defineCatalog({ ...catalog, settings: { theme: { about: "color theme", values: ["light", "dark"] }, period: { about: "period", values: ["7 days", "90 days"] } } });
  const at = { catalog: themed, tree: { ...tree, settings: { theme: "light", period: "7 days" } } };
  expect(await run("x", { intent: "screen", screen: "other", "page:theme": "dark" }, at)).toMatchObject({ kind: "do", label: "Set theme to dark", ops: [{ op: "setting", name: "theme", value: "dark" }] });
  expect(await run("x", { intent: "screen", screen: "other", "page:theme": "dark", "page:period": "90 days" }, at)).toMatchObject({ kind: "do", ops: [{ name: "theme" }, { name: "period" }] });
  expect(await run("dark and drop orders", { intent: { screen: 0.6, remove: 0.2 }, "page:theme": "dark" }, { ...at, script: { dark: { intent: "screen", "page:theme": "dark" }, "drop orders": { intent: "remove", target: "orders" } } })).toMatchObject({ kind: "do", ops: [{ name: "theme" }, { op: "remove", id: "orders" }] });
  expect((await run("x", { intent: "screen", screen: "other", "page:theme": "light" }, at)).kind).toBe("same");
  expect(await run("last 90 days", { intent: "show", "page:period": "90 days" }, at)).toMatchObject({ ops: [{ op: "setting", name: "period", value: "90 days" }] });
  expect(await run("visits, 90 days", { intent: "show", widget: "Kpi: visits", "page:period": "90 days" }, at)).toMatchObject({ ops: [{ op: "insert", type: "Kpi" }, { op: "setting", name: "period", value: "90 days" }] });
  expect(questions({ text: "x", catalog, tree }).screen).not.toMatchObject({ criteria: { other: expect.anything() } });
});

it("sends what a value means, but only for values the user may have", () => {
  const told = defineCatalog({ ...catalog, widgets: { ...catalog.widgets, Kpi: { ...catalog.widgets.Kpi, meanings: { metric: { revenue: "Money coming in", visits: "People on the site" } } } } });
  const sent = (c: Catalog) => JSON.stringify(questions({ text: "x", catalog: c, tree: { density: "comfortable", nodes: [] } }));
  expect(sent(told)).toMatch(/Key number, revenue: Money coming in/);
  const mine = restrict(told, { Kpi: { metric: ["visits"] } });
  expect(sent(mine)).toMatch(/People on the site/);
  expect(sent(mine) + JSON.stringify(mine)).not.toMatch(/revenue|Money/i);
});

it("the word matcher works without a model", async () => {
  const ask = (text: string) => interpret({ text, catalog, tree }, matchWords);
  expect(await ask("show low stock")).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "LowStock" }] });
  expect(await ask("hide the orders")).toMatchObject({ kind: "do", ops: [{ op: "remove", id: "orders" }] });
  expect(await ask("show low stock and hide the orders")).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "LowStock" }, { op: "remove", id: "orders" }] });
  expect(await ask("make it compact")).toMatchObject({ ops: [{ op: "density", value: "compact" }] });
  for (const text of ["sing me a song", "show the weather"]) expect((await ask(text)).kind).toBe("cant");
  const rooms = defineCatalog({ version: 1, widgets: { Visits: { about: "Today's visits", sizes: ["s"], props: { room: [1, 2, 3] }, defaults: {} } } });
  expect(await interpret({ text: "visits room 2", catalog: rooms, tree: { density: "comfortable", nodes: [] } }, matchWords)).toMatchObject({ label: "Show visits, room 2", ops: [{ op: "insert", type: "Visits", props: { room: 2 } }] });
});

it("tells the model what changed last only if the user points, and otherwise takes a bare request to mean it", async () => {
  const at = (text: string) => describeState({ text, catalog, tree, last: ["revs"] });
  for (const text of ["make that bigger", "remove it", "move this down"]) expect(at(text)).toHaveProperty("last changed");
  for (const text of ["put orders first", "bigger", "sales this week"]) expect(at(text)).not.toHaveProperty("last changed");
  const spread = { rev: 0.15, revs: 0.1, orders: 0.15, "(that)": 0.2 };
  expect(await run("bigger please", { intent: "bigger", target: spread }, { last: ["revs"] })).toMatchObject({ kind: "do", ops: [{ op: "resize", id: "revs", size: "l" }] });
  expect(await run("bigger please", { intent: "bigger", target: spread })).toMatchObject({ kind: "ask" });
  expect(await run("remove revenue", { intent: "remove", target: { rev: 0.5, revs: 0.45 } }, { last: ["orders"] })).toMatchObject({ kind: "ask" });
  expect(await run("show stock and put it first", { intent: "show", several: 0.9 }, { script: { "show stock": { intent: "show", widget: "LowStock" }, "put it first": { intent: "first", target: "(that)" } } })).toMatchObject({ kind: "do", ops: [{ op: "insert", id: "low-stock" }, { op: "move", id: "low-stock", after: "start" }] });
});

it("changes the whole screen", async () => {
  expect(await run("x", { intent: "smaller", screen: "compact", target: "(that)" })).toMatchObject({ kind: "do", ops: [{ op: "density", value: "compact" }] });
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
