import { expect, it, vi } from "vitest";
import { defineAccess, defineCatalog, openPage, propose, resolve, restrict, type Catalog, type Tree } from "@malleabo/core";
import { describeState, httpAsk, interpret, matchWords, questions, type Answer, type Decider, type Question } from "../src/index.js";
import { clef, clefApi, createAskHandler, gemini, jev, readAnswers } from "../src/server.js";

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
    if (qs.menu && !picks.menu) return {}; // then the main answers count
    for (const [key, q] of Object.entries(qs)) {
      const pick = picks[key];
      if (q.type === "noul") out[key] = { type: "noul", noul: typeof pick === "number" ? pick : key === "helps" ? 0.95 : 0.05 };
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
  expect(await run("x", { intent: "screen", screen: "other", "setting:theme": "dark" }, at)).toMatchObject({ kind: "do", label: "Set theme to dark", ops: [{ op: "setting", name: "theme", value: "dark" }] });
  expect(await run("x", { intent: "screen", screen: "other", "setting:theme": "dark", "setting:period": "90 days" }, at)).toMatchObject({ kind: "do", ops: [{ name: "theme" }, { name: "period" }] });
  expect(await run("dark and drop orders", { intent: { screen: 0.6, remove: 0.2 }, "setting:theme": "dark" }, { ...at, script: { dark: { intent: "screen", "setting:theme": "dark" }, "drop orders": { intent: "remove", target: "orders" } } })).toMatchObject({ kind: "do", ops: [{ name: "theme" }, { op: "remove", id: "orders" }] });
  expect((await run("x", { intent: "screen", screen: "other", "setting:theme": "light" }, at)).kind).toBe("same");
  expect(await run("last 90 days", { intent: "show", "setting:period": "90 days" }, at)).toMatchObject({ ops: [{ op: "setting", name: "period", value: "90 days" }] });
  expect(await run("visits, 90 days", { intent: "show", widget: "Kpi: visits", "setting:period": "90 days" }, at)).toMatchObject({ ops: [{ op: "insert", type: "Kpi" }, { op: "setting", name: "period", value: "90 days" }] });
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
  expect(await run("log me out", { intent: "screen", screen: "clear" })).not.toMatchObject({ kind: "do" });
  const wiped = await run("wipe it all", { intent: "screen", screen: "clear" });
  expect(wiped.kind === "do" && propose(catalog, [], wiped.ops).nodes).toEqual([]);
});

it("offers guesses when it isn't sure, and declines when it has no idea", async () => {
  const out = await run("the thing", { helps: 0.5, intent: { show: 0.5, remove: 0.45 }, widget: { "Kpi: visits": 0.5, missing: 0.3 }, target: { rev: 0.7, orders: 0.2 } });
  expect(out.kind).toBe("ask");
  expect(out.kind === "ask" && out.options.map((o) => o.label)).toEqual(["Remove Key number, revenue", "Show Key number, visits"]);
  expect(await run("poem", { intent: "other" })).toEqual({ kind: "cant", reason: "off-topic" });
  expect(await run("the weather", { intent: "show", widget: "missing" })).toEqual({ kind: "cant", reason: "missing" });
});

it("does every part of a longer request, and says which part wasn't clear", async () => {
  const text = "show low stock, drop the orders and juggle";
  const out = await run(text, { several: 0.9 }, { script: { "show low stock": { intent: "show", widget: "LowStock" }, "drop the orders": { intent: "remove", target: "orders" }, "drop juggle": { intent: "other" } } });
  expect(out).toMatchObject({ kind: "do", label: "Show low stock. Remove orders", unsure: ["drop juggle"], ops: [{ op: "insert", id: "low-stock" }, { op: "remove", id: "orders" }] });
});

it("asks what \"them\" means once it is on the screen", async () => {
  const seen: string[][] = [], decide: Decider = async (state, qs) => {
    const { request } = state as { request: string }, target = qs.target?.type === "choice" ? Object.keys(qs.target.criteria) : [];
    if (request === "make them bigger") seen.push(target);
    return scripted({ "show visits": { intent: "show", widget: "Kpi: visits" }, "make them bigger": { intent: "bigger", target: "(that)" } }).decide(state, qs);
  };
  const out = await interpret({ text: "show visits and make them bigger", catalog, tree }, decide);
  expect(seen).toEqual([expect.arrayContaining(["kpi-visits"])]);
  expect(out).toMatchObject({ kind: "do", ops: [{ op: "insert", id: "kpi-visits" }, { op: "resize", id: "kpi-visits", size: "m" }] });
});

it("never empties the page because of \"them\"", async () => {
  const script: Script = { "put stock first": { intent: "first", widget: "LowStock" }, "take them all away": { intent: "screen", screen: "clear" } };
  expect(await run("put stock first. take them all away", {}, { script })).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "LowStock" }], unsure: ["take them all away"] });
});

it("hears a second request by its verb, even if the model doesn't", async () => {
  const script: Script = { "show stock": { intent: "show", widget: "LowStock" }, "hide orders": { intent: "remove", target: "orders" } };
  expect(await run("show stock and hide orders", { intent: "remove", target: "orders", several: 0.3 }, { script })).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "LowStock" }, { op: "remove", id: "orders" }] });
  // Heard, but not clear: better to say so than to leave it out.
  expect(await run("show stock and hide orders", { intent: "remove", target: "orders" }, { script: { ...script, "show stock": { helps: 0.5, intent: { show: 0.2 }, widget: "LowStock" } } })).toMatchObject({ kind: "do", ops: [{ op: "remove", id: "orders" }], unsure: ["show stock"] });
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

const kpi = { id: "rev", type: "Kpi", size: "s" as const, props: { metric: "revenue", days: 30 } };
const { base: _, ...bare } = catalog;
const paged = defineCatalog({
  ...bare,
  widgets: { ...catalog.widgets, Menu: { name: "Sidebar", about: "The list of pages", sizes: ["s"], sides: ["left", "right", "top"], props: {}, defaults: {} } },
  settings: { theme: { about: "color theme", values: ["light", "dark"] } },
  frame: [{ id: "menu", type: "Menu", size: "s", side: "left", props: {} }],
  pages: {
    home: { base: catalog.base },
    stock: { about: "What is running out" },
    extra: { pill: "optional" },
    close: { name: "Month end", malleable: false, base: { density: "comfortable", nodes: [kpi] } },
    settings: { malleable: false, pill: "always" },
  },
});
const page = (id: string, text: string, picks: Script[string], script: Script = {}) => { const c = openPage(paged, id); return run(text, picks, { catalog: c, tree: resolve(c, []).tree, script }); };

it("opens pages, and adds and removes their pills", async () => {
  expect(await page("home", "stock page", { intent: "go", page: "stock" })).toEqual({ kind: "do", label: "Open Stock", ops: [], go: "stock", p: expect.any(Number) });
  expect(await page("home", "go home", { intent: "go", page: "home" })).toEqual({ kind: "same", label: "Open Home" });
  expect(await page("home", "payroll page", { intent: "go", page: "(none)" })).toEqual({ kind: "cant", reason: "missing" });
  expect(await page("home", "add extra to the menu", { intent: "pin", page: "extra" })).toMatchObject({ kind: "do", ops: [{ op: "pin", page: "extra" }] });
  expect((await page("home", "add stock to the menu", { intent: "pin", page: "stock" })).kind).toBe("same");
  expect(await page("home", "drop stock from the menu", { intent: "unpin", page: "stock" })).toMatchObject({ ops: [{ op: "unpin", page: "stock" }] });
  expect(await page("home", "drop settings from the menu", { intent: "unpin", page: "settings" })).toEqual({ kind: "cant", reason: "locked" });
  expect(await page("home", "stuff about stock", { intent: { go: 0.3, show: 0.2 }, page: "stock" })).toMatchObject({ kind: "ask", options: [{ go: "stock" }] });
});

it("a locked page says so, but its colors and the sidebar can change", async () => {
  expect(await page("close", "drop revenue", { intent: "remove", target: "rev" })).toEqual({ kind: "cant", reason: "locked" });
  expect(await page("close", "add stock", { intent: "show", widget: "LowStock" })).toEqual({ kind: "cant", reason: "locked" });
  expect(await page("settings", "drop the chart", { intent: "remove" })).toEqual({ kind: "cant", reason: "locked" });
  expect(await page("close", "dark", { intent: "screen", "setting:theme": "dark" })).toMatchObject({ ops: [{ op: "setting", name: "theme", value: "dark" }] });
  expect(await page("close", "hide the sidebar", { intent: "remove", target: "menu" })).toMatchObject({ ops: [{ op: "remove", id: "menu" }] });
  expect(await page("close", "write a poem", { intent: "other" })).toEqual({ kind: "cant", reason: "off-topic" });
});

it("moves the sidebar to another side, and wiping the page leaves it", async () => {
  expect(await page("home", "menu on the right", { intent: "dock", side: "right" })).toMatchObject({ label: "Move Sidebar to the right", ops: [{ op: "dock", id: "menu", side: "right" }] });
  expect((await page("home", "menu on the left", { intent: "dock", side: "left" })).kind).toBe("same");
  expect(await page("home", "menu to the top", { intent: "first", target: "menu" })).toMatchObject({ ops: [{ op: "dock", id: "menu", side: "top" }] });
  expect(await page("home", "orders to the top", { intent: "first", target: "rev" })).toMatchObject({ kind: "same" }); // the sidebar isn't above it
  expect(await page("home", "clear it", { intent: "screen", screen: "clear" })).toMatchObject({ ops: [{ id: "rev" }, { id: "revs" }, { id: "orders" }] });
  const c = openPage(paged, "home"), gone = propose(c, [], [{ op: "remove", id: "menu" }]);
  expect(await run("menu on the right", { intent: "dock", side: "right" }, { catalog: c, tree: gone })).toMatchObject({ ops: [{ op: "insert", type: "Menu", side: "right" }] });
});

it("a page's name in a list isn't a wish to open it", async () => {
  const parts: Script = { visits: { intent: "show", widget: "Kpi: visits" }, stock: { intent: "show", widget: "LowStock" } };
  expect(await page("extra", "visits and stock", { intent: "show", several: 0.9 }, parts)).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Kpi" }, { op: "insert", type: "LowStock" }] });
});

it("does the rest of a request before it opens the page, and leaves out what belongs there", async () => {
  const parts: Script = { "dark": { intent: "screen", "setting:theme": "dark" }, "open stock": { intent: "go", page: "stock" }, "show visits": { intent: "show", widget: "Kpi: visits" } };
  expect(await page("home", "dark and open stock", { intent: "go", several: 0.9 }, parts)).toMatchObject({ kind: "do", go: "stock", ops: [{ op: "setting" }] });
  expect(await page("home", "open stock and show visits", { intent: "go", several: 0.9 }, parts)).toMatchObject({ kind: "do", go: "stock", ops: [], unsure: ["show visits"] });
});

it("knows a page by its name, whatever the model thinks", async () => {
  expect(await page("home", "take stock out of the menu", { intent: "unpin", page: { "(none)": 0.6, stock: 0.3 } })).toMatchObject({ kind: "do", ops: [{ op: "unpin", page: "stock" }] });
  expect(await page("home", "i dont need the stock tab", { intent: { remove: 0.55, unpin: 0.4 }, target: "menu" })).toMatchObject({ kind: "do", ops: [{ op: "unpin", page: "stock" }] });
  expect(await page("home", "i dont need the menu", { intent: "remove", target: "menu" })).toMatchObject({ ops: [{ op: "remove", id: "menu" }] });
  expect(await page("home", "MONTH-END please", { intent: "go", page: "(none)" })).toMatchObject({ go: "close" });
});

it("a page with only a sidebar around it counts as empty", async () => {
  const at = (text: string, picks: Script[string]) => page("extra", text, picks);
  expect(await at("orders first", { intent: "first", widget: "Orders", target: { "(absent)": 0.5, "(that)": 0.3, menu: 0.1 } })).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Orders", after: "start" }] });
  // The sidebar is the only thing there, so the model picks it.
  for (const p of ["extra", "home"]) expect(await page(p, "running out first", { intent: "first", widget: { LowStock: 0.55, "Kpi: orders": 0.1 }, target: { menu: 0.7, "(absent)": 0.2 } })).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "LowStock", after: "start" }] });
  expect(await at("sidebar to the top", { intent: "first", widget: { LowStock: 0.5 }, target: "menu" })).toMatchObject({ ops: [{ op: "dock", id: "menu", side: "top" }] });
  expect((await at("remove it", { intent: "remove", target: "(that)" })).kind).not.toBe("do"); // the sidebar isn't "it"
  expect(await at("hide the sidebar", { intent: "remove", target: "menu" })).toMatchObject({ ops: [{ op: "remove", id: "menu" }] });
});

it("opening a page gives it its pill, so they can find it again", async () => {
  expect(await page("home", "show me the extra stuff", { intent: "go", page: "extra" })).toMatchObject({ kind: "do", go: "extra", ops: [{ op: "pin", page: "extra" }] });
  expect(await page("home", "extra", {})).toMatchObject({ go: "extra", ops: [{ op: "pin", page: "extra" }] });
  expect(await page("home", "settings", {})).toMatchObject({ go: "settings", ops: [] });
  const parts: Script = { "add extra to my sidebar": { intent: "pin", page: "extra" }, "open it": { intent: "go" } };
  expect(await page("home", "add extra to my sidebar and open it", { intent: "pin", page: "extra" }, parts)).toMatchObject({ go: "extra", ops: [{ op: "pin", page: "extra" }] });
});

it("opens a page asked for by its own name without the model, unless a widget shows that too", async () => {
  const ask = async (text: string, on = "home") => { const c = openPage(paged, on), { decide, asked } = scripted({}); return { out: await interpret({ text, catalog: c, tree: resolve(c, []).tree }, decide), asked: asked.length }; };
  for (const text of ["show me extra", "Show extra", "open the extra page", "go to extra please", "take me to extra"]) expect([text, await ask(text)]).toMatchObject([text, { asked: 0, out: { kind: "do", go: "extra", ops: [{ op: "pin", page: "extra" }] } }]);
  expect(await ask("show me month-end")).toMatchObject({ asked: 0, out: { go: "close" } });
  expect(await ask("show me extra", "extra")).toEqual({ asked: 0, out: { kind: "same", label: "Open Extra" } });
  expect(await ask("show the extra tab")).toMatchObject({ asked: 0, out: { ops: [{ op: "pin", page: "extra" }] } });
  // Stock is also a widget, and the rest says more than a name.
  for (const text of ["show me stock", "show extra in the sidebar", "show me extra orders", "don't show me extra"]) expect([text, (await ask(text)).asked > 0]).toEqual([text, true]);
});

it("adds or removes several pills at once", async () => {
  const bare = defineCatalog({ ...paged, pages: { home: { pill: "optional" }, orders: { pill: "optional" }, stock: { pill: "optional" }, settings: { pill: "always" } } });
  const ask = (text: string, picks: Script[string], pinned: string[] = [], script: Script = {}) => run(text, picks, { catalog: openPage(bare), tree: resolve(openPage(bare), pinned.length ? [{ id: "a", base: 3, why: "x", ops: pinned.map((page) => ({ op: "pin" as const, page })) }] : []).tree, script });
  expect(await ask("add orders and stock to my sidebar", { intent: "pin", page: "orders", several: 0.9 })).toMatchObject({ kind: "do", label: "Add Orders and Stock to the sidebar", ops: [{ op: "pin", page: "orders" }, { op: "pin", page: "stock" }] });
  expect(await ask("add orders and stock to my sidebar", { intent: "pin", page: "orders" }, ["orders"])).toMatchObject({ ops: [{ page: "stock" }] });
  expect(await ask("add all the pages to my sidebar", { intent: "pin", page: "(none)" })).toMatchObject({ ops: [{ page: "home" }, { page: "orders" }, { page: "stock" }] });
  expect(await ask("take every page out of the menu", { intent: "unpin", page: "(none)" }, ["orders", "stock"])).toMatchObject({ ops: [{ op: "unpin", page: "orders" }, { op: "unpin", page: "stock" }] }); // Settings stays
  const parts: Script = { "add orders to my sidebar": { intent: "pin", page: "orders" }, "remove stock from it": { intent: "unpin", page: "stock" } };
  expect(await ask("add orders to my sidebar and remove stock from it", { intent: "pin", page: "orders" }, ["stock"], parts)).toMatchObject({ ops: [{ op: "pin", page: "orders" }, { op: "unpin", page: "stock" }] });
});

it("knows a pill by any name, without asking the model", async () => {
  const c = openPage(paged, "home"), low = { ...paged.widgets, LowStock: { ...paged.widgets.LowStock, name: "Low stock" } }, named = openPage(defineCatalog({ ...paged, widgets: low }), "home");
  const ask = async (text: string, on = named) => { const { decide, asked } = scripted({}), out = await interpret({ text, catalog: on, tree: resolve(on, []).tree }, decide); expect([text, asked.length]).toEqual([text, 0]); return out; };
  for (const text of ["hide the stock pill", "remove the stock tab", "get rid of the stock button please", "I don't want the Stock link", "delete stock chip", "take away the shortcut to stock", "hide the stock menu item"]) expect(await ask(text)).toMatchObject({ kind: "do", ops: [{ op: "unpin", page: "stock" }] });
  expect(await ask("hide the home and stock pills")).toMatchObject({ label: "Take Home and Stock out of the sidebar", ops: [{ page: "home" }, { page: "stock" }] });
  expect(await ask("remove all the pills")).toMatchObject({ ops: [{ page: "home" }, { page: "stock" }, { page: "close" }] }); // Settings stays
  for (const text of ["add an extra pill", "show the extra tab", "enable the extra button", "give me a button for extra"]) expect(await ask(text)).toMatchObject({ kind: "do", ops: [{ op: "pin", page: "extra" }] });
  expect(await ask("click the stock pill")).toMatchObject({ go: "stock" });
  expect(await ask("show the stock pill")).toMatchObject({ kind: "same" });
  expect(await ask("hide the settings pill")).toEqual({ kind: "cant", reason: "locked" });

  // Anything more than that is for the model.
  for (const text of ["hide the stock pill and the revenue chart", "put the stock pill first", "don't hide the stock pill", "why is there a stock pill", "make the stock pill red"]) {
    const { decide, asked } = scripted({});
    await interpret({ text, catalog: named, tree: resolve(named, []).tree }, decide);
    expect([text, asked.length > 0]).toEqual([text, true]);
  }
  const dark: Script = { "make it dark": { intent: "screen", "setting:theme": "dark" } };
  expect(await run("hide the stock pill and make it dark", {}, { catalog: c, tree: resolve(c, []).tree, script: dark })).toMatchObject({ kind: "do", ops: [{ op: "unpin", page: "stock" }, { op: "setting" }] });
});

it("does what is asked of a widget or a setting by its own name, without asking the model", async () => {
  const shop = defineCatalog({ version: 1, settings: { theme: { about: "colors", values: ["light", "dark"] }, period: { about: "time", values: ["30 days", "90 days"] } }, widgets: {
    Reviews: { about: "What customers say", sizes: ["s", "m"], props: {}, defaults: {} }, Map: { name: "World map", about: "Where orders come from", sizes: ["m"], props: {}, defaults: {} },
    Kpi: { name: "Number", about: "A number", sizes: ["s"], props: { metric: ["orders", "visits"] }, defaults: { metric: "orders" } }, Orders: { about: "Recent orders", sizes: ["m"], props: {}, defaults: {} },
  } });
  const tree = propose(shop, [], [{ op: "insert", id: "list", type: "Orders" }, { op: "insert", id: "map", type: "Map" }]);
  const ask = async (text: string, on = tree) => { const { decide, asked } = scripted({}), out = await interpret({ text, catalog: shop, tree: on, place: "start" }, decide); return asked.length ? "asks" : out; };
  for (const text of ["reviews", "Show me the reviews please", "add reviews here", "can I get the reviews widget back"]) expect(await ask(text)).toMatchObject({ kind: "do", label: "Show reviews", ops: [{ op: "insert", type: "Reviews", after: "start" }] });
  for (const text of ["hide the world map", "I don't want the world map anymore", "get rid of the world map"]) expect(await ask(text)).toMatchObject({ kind: "do", ops: [{ op: "remove", id: "map" }] });
  expect(await ask("put the world map first")).toMatchObject({ ops: [{ op: "move", id: "map", after: "start" }] });
  expect(await ask("show the world map")).toMatchObject({ kind: "same", label: "Show World map" });
  expect(await ask("hide the reviews")).toEqual({ kind: "cant", reason: "absent" });
  for (const text of ["make it dark", "dark mode", "switch to the dark theme please"]) expect(await ask(text)).toMatchObject({ kind: "do", label: "Set theme to dark", ops: [{ op: "setting", name: "theme", value: "dark" }] });
  expect(await ask("show the last 90 days")).toMatchObject({ ops: [{ name: "period", value: "90 days" }] });
  expect(await ask("light mode")).toMatchObject({ kind: "same" });
  expect(await ask("reviews and dark mode")).toMatchObject({ kind: "do", label: "Show reviews. Set theme to dark" });
  // "orders" is a widget, and also what the number can show. The rest says more than a name.
  for (const text of ["hide the orders", "why hide the world map", "don't hide the world map", "reviews from last week", "world map with reviews", "visits in the dark", "orders, last 90 days", "world map can go", "world map away", "hide the reviews and the world map", "reviews and the world map gone"]) expect([text, await ask(text)]).toEqual([text, "asks"]);
});

it("puts one widget by another", async () => {
  const grid = defineCatalog({ version: 1, widgets: { Kpi: catalog.widgets.Kpi, Trend: catalog.widgets.Trend, Orders: catalog.widgets.Orders, LowStock: catalog.widgets.LowStock } });
  const k = (id: string, metric: string) => ({ id, type: "Kpi", size: "s" as const, props: { metric, days: 30 } }), m = (id: string, type: string, props: Record<string, string | number>) => ({ id, type, size: "m" as const, props });
  const at = { catalog: grid, tree: { density: "comfortable" as const, nodes: [k("rev", "revenue"), k("vis", "visits"), m("chart", "Trend", { metric: "revenue", style: "line" }), m("list", "Orders", { status: "all", limit: 5 })] } };
  const after = async (text: string, picks: Script[string], last: string[] = []) => { const out = await run(text, { intent: "place", ...picks }, { ...at, last }); if (out.kind !== "do") throw new Error(JSON.stringify(out)); return { label: out.label, nodes: propose(grid, [], out.ops, at.tree).nodes }; };
  const order = async (...args: Parameters<typeof after>) => { const { label, nodes } = await after(...args); return [label, nodes.map((n) => n.id).join(" ")]; };
  /** What it looks like: a letter per widget, four to a row, each in the first gap that fits. */
  const picture = async (...args: Parameters<typeof after>) => {
    const rows: string[][] = [];
    for (const n of (await after(...args)).nodes) {
      const wide = { s: 1, m: 2, l: 4 }[n.size];
      for (let row = 0, done = false; !done; row++) {
        const cells = (rows[row] ??= [".", ".", ".", "."]), col = [0, 1, 2, 3].find((c) => c + wide <= 4 && cells.slice(c, c + wide).every((x) => x === "."));
        if (col !== undefined) { cells.fill(n.id[0]!, col, col + wide); done = true; }
      }
    }
    return rows.map((x) => x.join("")).join("/");
  };
  // It starts as rvcc/ll..
  expect(await picture("revenue next to the orders list", { mover: "rev", near: "list" })).toMatch(/llr|rll/);
  expect(await picture("orders above revenue", { mover: "list", near: "rev" })).toMatch(/^[^r]*l[^r]*\/.*r/);
  expect(await run("revenue below visits", { intent: "place", mover: "rev", near: "vis" }, at)).toEqual({ kind: "cant", reason: "no-room" }); // it would slide up into the gap beside it
  expect(await picture("visits to the left of revenue", { mover: "vis", near: "rev" })).toBe("vrcc/ll..");
  expect(await picture("orders list beside the chart", { mover: "list", near: "chart" })).toMatch(/ccll|llcc/); // the row was full
  expect(await picture("orders above revenue", { intent: "first", mover: "list", near: "rev", target: "rev" })).toMatch(/^[^r]*l[^r]*\/.*r/); // sounded like the top of the page
  expect(await picture("put it under the chart", { mover: "(that)", near: "chart" }, ["vis"])).toMatch(/^[^v]*cc[^v]*\/.*v/);
  expect(await order("swap revenue and the orders list", { mover: "rev", near: "list" })).toEqual(["Swap Key number, revenue and orders", "list vis chart rev"]);
  // Two small ones always end up side by side, so there is no "above". Better to say so than to claim it's done.
  const two = { ...at, tree: { ...at.tree, nodes: [k("rev", "revenue"), k("vis", "visits")] } };
  expect(await run("visits above revenue", { intent: "place", mover: "vis", near: "rev" }, two)).toEqual({ kind: "cant", reason: "no-room" });
  expect(await run("visits next to revenue", { intent: "place", mover: "vis", near: "rev" }, two)).toMatchObject({ kind: "same" });
  for (const text of ["revenue first", "revenue above everything else", "put it below the rest", "revenue before all the others"]) expect(questions({ text, ...at })).not.toHaveProperty("mover");
  expect(await interpret({ text: "put visits below the orders list", ...at }, matchWords)).toMatchObject({ kind: "do", label: "Move Key number, visits below orders" });
});

it("knows words about size, and jumps to a size they name", async () => {
  const sized = defineCatalog({ version: 1, widgets: { Trend: { ...catalog.widgets.Trend, sizes: ["s", "m", "l"] }, Orders: catalog.widgets.Orders } });
  const at = (size: "s" | "m" | "l") => ({ catalog: sized, tree: { density: "comfortable" as const, nodes: [{ id: "t", type: "Trend", size, props: { metric: "orders", style: "line" } }, { id: "o", type: "Orders", size: "m" as const, props: { status: "all", limit: 5 } }] } });
  const to = async (text: string, from: "s" | "m" | "l", intent: string) => { const out = await run(text, { intent, target: "t", widget: "Trend: orders" }, at(from)); return out.kind === "do" ? [out.label.split(":")[0], ...out.ops] : out.kind; };
  const sizes = (s: string, label: string) => [label, { op: "resize", id: "t", size: s }];
  expect(await to("expand the orders tile", "s", "show")).toEqual(sizes("m", "Make bigger")); // the model heard "show"
  expect(await to("orders per day full width", "s", "bigger")).toEqual(sizes("l", "Make bigger"));
  expect(await to("orders per day half the row", "s", "smaller")).toEqual(sizes("m", "Make bigger")); // the size they name wins
  expect(await run("orders half width", { intent: { bigger: 0.3, smaller: 0.3 }, target: "t", widget: "Trend: orders" }, at("s"))).toMatchObject({ kind: "do", ops: [{ op: "resize", size: "m" }] });
  expect(await to("shrink the orders tile", "l", "show")).toEqual(sizes("m", "Make smaller"));
  expect(await to("orders tile as small as possible", "l", "smaller")).toEqual(sizes("s", "Make smaller"));
  expect(await to("orders takes up half my screen, make it smaller", "m", "smaller")).toEqual(sizes("s", "Make smaller"));
  expect(await to("make the orders tile half the size", "l", "smaller")).toEqual(sizes("m", "Make smaller"));
  expect(await to("orders full width", "l", "bigger")).toBe("same");
  expect(await to("show the full orders trend", "s", "show")).toBe("same"); // asks to see it
});

it("the sidebar only counts as the widget they mean if they mention it", async () => {
  const c = openPage(paged, "extra"), at = { catalog: c, tree: resolve(c, []).tree }, widget = { Menu: 0.45, Orders: 0.4 };
  expect(await run("orders first", { intent: "first", widget, target: "menu" }, at)).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Orders", after: "start" }] });
  expect(await run("show the menu", { intent: "show", widget: "Menu" }, at)).toMatchObject({ kind: "same", label: "Show Sidebar" });
});

it("a widget's name isn't the name of the page inside it", async () => {
  const c = openPage(defineCatalog({ ...paged, widgets: { ...paged.widgets, LowStock: { ...paged.widgets.LowStock, name: "Low stock" } } }), "home");
  expect(await run("low stock first", { intent: { order: 0.5, first: 0.4 }, widget: "LowStock", target: "(absent)", moved: "stock", spot: "first" }, { catalog: c, tree: resolve(c, []).tree })).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "LowStock", after: "start" }] });
});

it("puts the pills in another order", async () => {
  const c = openPage(paged, "home"), { tree } = resolve(c, []); // home, stock, close, settings
  const order = async (text: string, picks: Script[string]) => { const out = await run(text, picks, { catalog: c, tree }); return out.kind === "do" ? [out.label, propose(c, [], out.ops, tree).pills!.join(" "), out.ops.length] : out; };
  expect(await order("stock first in my sidebar", { intent: "order", moved: "stock", spot: "first" })).toEqual(["Move Stock to the top of the sidebar", "stock home close settings", 1]);
  expect(await order("home at the end of the menu", { intent: "order", moved: "home", spot: "last" })).toEqual(["Move Home to the end of the sidebar", "stock close settings home", expect.any(Number)]);
  expect(await order("settings above stock", { intent: "order", moved: "settings", spot: "above stock" })).toEqual(["Move Settings above Stock", "home settings stock close", 1]);
  expect(await order("stock below month end", { intent: "order", moved: "stock", spot: "below close" })).toEqual(["Move Stock below Month end", "home close stock settings", 1]);
  expect(await order("swap home and settings", { intent: "order", moved: "home", spot: "swap settings" })).toEqual(["Swap Home and Settings", "settings stock close home", expect.any(Number)]);
  expect(await order("sort the menu", { intent: "order", spot: "alphabet" })).toEqual(["Sort the sidebar by name", "home close settings stock", expect.any(Number)]);
  expect(await order("extra first in the menu", { intent: "order", moved: "extra", spot: "first" })).toEqual(["Move Extra to the top of the sidebar", "extra home stock close settings", 1]); // gets its pill too
  // Two names: the model may not say which one moves, but the landmark does.
  expect(await order("move home below stock", { intent: "order", moved: "(none)", spot: "below stock" })).toEqual(["Move Home below Stock", "stock home close settings", 1]);
  expect(await order("swap home and stock", { intent: "order", moved: { home: 0.5, stock: 0.5 }, spot: { "swap stock": 0.5, "swap home": 0.4 } })).toEqual(["Swap Home and Stock", "stock home close settings", 1]);
  // No page in it, so it is about the widgets.
  expect(await run("trend first", { intent: { order: 0.5, first: 0.4 }, widget: "Trend: revenue", target: "revs", moved: "stock", spot: "first" }, { catalog: c, tree })).toMatchObject({ ops: [{ op: "move", id: "revs", after: "start" }] });
  // Heard as moving the sidebar itself, but it names a page.
  expect(await order("put stock at the top of the sidebar", { intent: "first", target: "menu" })).toEqual(["Move Stock to the top of the sidebar", "stock home close settings", 1]);
  expect(await order("home first", { intent: "order", moved: "home", spot: "first" })).toEqual({ kind: "same", label: "Move Home to the top of the sidebar" });
});

it("just the name of a page opens it, without asking the model", async () => {
  for (const text of ["Month end", "month-end page", "the stock tab please"]) {
    const { decide, asked } = scripted({}), c = openPage(paged, "home");
    expect(await interpret({ text, catalog: c, tree: resolve(c, []).tree }, decide)).toMatchObject({ kind: "do", go: text.includes("stock") ? "stock" : "close" });
    expect(asked).toEqual([]);
  }
});

it("never removes something else when what they name isn't there", async () => {
  const spread = { "(absent)": 0.31, "(that)": 0.27, menu: 0.12, rev: 0.05 }, picks = { intent: "remove", widget: "LowStock", target: spread }, c = openPage(paged, "home"), { tree } = resolve(c, []);
  for (const last of [[], ["menu"], ["rev"]]) expect(await run("hide low items", picks, { catalog: c, tree, last })).toEqual({ kind: "cant", reason: "absent" });
  // Naming nothing at all leads to a question, not to losing the last thing they touched.
  expect(await run("remove please", { ...picks, widget: "missing" }, { catalog: c, tree, last: ["rev"] })).toMatchObject({ kind: "ask" });
  expect(await run("bigger please", { ...picks, intent: "bigger", widget: "missing" }, { catalog: c, tree, last: ["rev"] })).toMatchObject({ kind: "do", ops: [{ op: "resize", id: "rev" }] });
});

it("\"it\" can be the page from the first half", async () => {
  const parts: Script = { "add extra to my sidebar": { intent: "pin", page: "extra" }, "open it": { intent: "go", page: "home" } };
  expect(await page("home", "add extra to my sidebar and open it", { intent: "pin", page: "extra" }, parts)).toMatchObject({ kind: "do", ops: [{ op: "pin", page: "extra" }], go: "extra" });
});

it("something to add that is no page, but is a widget, goes on the page", async () => {
  expect(await page("home", "add what is running out", { intent: { pin: 0.45, show: 0.3 }, page: "(none)", widget: "LowStock" }, {})).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "LowStock" }] });
});

it("names the page they are on only if they point at it, so it doesn't stand in for the one they name", () => {
  const at = (text: string) => describeState({ text, catalog: openPage(paged, "stock"), tree });
  expect(at("take this page out of the menu")).toHaveProperty("this page", "Stock");
  expect(at("take home out of the menu")).not.toHaveProperty("this page");
});

it("asks nothing about pages or sides in an app without them", () => {
  const q = questions({ text: "x", catalog, tree });
  expect(q).not.toHaveProperty("page");
  expect(q).not.toHaveProperty("side");
  expect(q.intent).not.toMatchObject({ criteria: { go: expect.anything() } });
});

it("the ask route answers for the page the user is on, and only for pages they may have", async () => {
  const access = defineAccess<null>(paged, () => ({ Kpi: true, Menu: true, "page:home": true, "page:stock": true }));
  const { decide, asked } = scripted({ go: { intent: "go", page: "stock" } });
  const ask = httpAsk("http://x/ask", (url, init) => createAskHandler({ catalog: paged, decide, user: () => "ana", access: () => access.manifest(null) })(new Request(url as string, init)));
  expect(await ask({ text: "go", deltas: [], last: [], version: 3, page: "home" })).toMatchObject({ go: "stock" });
  expect(JSON.stringify(asked)).not.toMatch(/Month end/);
  await expect(ask({ text: "go", deltas: [], last: [], version: 3, page: "close" })).rejects.toThrow(/page isn't available/);
});

it("models that need a key refuse to run in a browser", () => {
  vi.stubGlobal("document", {});
  try {
    for (const make of [() => clefApi({ account: "a", token: "t" }), () => jev({ key: "k" }), () => gemini({ key: "k" })]) expect(make).toThrow(/only runs on a server/);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(() => clefApi({ account: "a", token: "t" })).not.toThrow();
});
