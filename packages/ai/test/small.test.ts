import { expect, it, vi } from "vitest";
import { defineCatalog, propose } from "@malleabo/core";
import { interpret, questions, smallFirst, smallModel, trySmall, type Ask, type Outcome, type Question } from "../src/index.js";

const D = 8, DIM = 4, WORDS = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", ..."abcdefghijklmnopqrstuvwxyz0123456789".split("").flatMap((c) => [c, `##${c}`]), "show", "hide", "reviews", "map"];
const INTENTS = ["show", "remove", "bigger", "smaller", "first", "last", "compact", "roomy", "undo", "clear", "other", "beyond"];

/** A network with made-up weights in the real file format. Its answers mean nothing, but it reads and adds up like the real one. */
function madeUp({ cut = 0, intent }: { cut?: number; intent?: string } = {}): ArrayBuffer {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const shapes: Record<string, number[]> = {
    "bert.embeddings.word_embeddings.words": [WORDS.length, 4], "bert.embeddings.word_embeddings.up": [4, D], "bert.embeddings.position_embeddings.weight": [16, D],
    ...Object.fromEntries([["intent", INTENTS.length, D], ["points", 1, D], ["ask_widget", DIM, D], ["ask_value", DIM, D], ["option", DIM, D], ["word", DIM, D], ...["attention.self.query", "attention.self.key", "attention.self.value", "attention.output.dense"].map((n) => [`bert.encoder.layer.0.${n}`, D, D]), ["bert.encoder.layer.0.intermediate.dense", 16, D], ["bert.encoder.layer.0.output.dense", D, 16]].flatMap(([n, out, into]) => [[`${n}.weight`, [out, into]], [`${n}.bias`, [out]]])),
    ...Object.fromEntries(["bert.embeddings.LayerNorm", "bert.encoder.layer.0.attention.output.LayerNorm", "bert.encoder.layer.0.output.LayerNorm"].flatMap((n) => [[`${n}.weight`, [D]], [`${n}.bias`, [D]]])),
  };
  const tensors: Record<string, [number[], number]> = {}, parts: Uint8Array[] = [];
  let at = 0;
  const put = (a: Float32Array | Int8Array) => { const bytes = new Uint8Array(a.buffer), padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4); padded.set(bytes); parts.push(padded); at += padded.length; };
  for (const [name, shape] of Object.entries(shapes)) {
    tensors[name] = [shape, at];
    const [rows = 0, cols] = shape;
    if (cols === undefined) put(Float32Array.from({ length: rows }, (_, i) => (name === "intent.bias" && INTENTS[i] === intent ? 50 : random())));
    else { put(new Float32Array(rows).fill(1 / 127)); put(Int8Array.from({ length: rows * cols }, () => Math.round(random() * 127))); }
  }
  let head = JSON.stringify({ tensors, vocab: WORDS, intents: INTENTS, layers: 1, heads: 2, max: 16, cut, scale: [2, 2], mix: [1, 1], none: [-9, -9, 4] });
  head += " ".repeat((4 - (head.length % 4)) % 4);
  const file = new Uint8Array(4 + head.length + at);
  new DataView(file.buffer).setUint32(0, head.length, true);
  file.set(new TextEncoder().encode(head), 4);
  let to = 4 + head.length;
  for (const p of parts) { file.set(p, to); to += p.length; }
  return file.buffer;
}

const catalog = defineCatalog({ version: 1, settings: { theme: { about: "colors", values: ["light", "dark"] }, period: { about: "time", values: ["30 days", "90 days"] } }, widgets: {
  Reviews: { about: "What customers say", sizes: ["s", "m"], props: {}, defaults: {} }, Map: { about: "Where orders come from", sizes: ["m"], props: {}, defaults: {} },
  Kpi: { about: "A number", sizes: ["s"], props: { metric: ["orders", "visits"], days: { min: 1, max: 90 } }, defaults: { metric: "orders", days: 30 } },
} }), tree = propose(catalog, [], [{ op: "insert", id: "map", type: "Map" }, { op: "insert", id: "kpi", type: "Kpi" }]);
const ask = (text: string) => ({ text, catalog, tree });

it("answers every question it is asked, with chances that add up", async () => {
  const { decide } = smallModel(madeUp()), request = ask("top 5 orders"), qs = questions(request), out = await decide({ request: request.text }, qs);
  expect(Object.keys(out).sort()).toEqual(Object.keys(qs).sort());
  for (const [name, q] of Object.entries(qs) as [string, Question][]) {
    const a = out[name]!;
    if (q.type !== "choice" || a.type !== "choice") continue;
    expect(q.criteria).toHaveProperty([a.choice]);
    // What is beyond the model is missing from "intent" on purpose: it makes the rest less sure.
    if (name !== "intent") expect([name, Object.values(a.probabilities).reduce((x, y) => x + y, 0)]).toEqual([name, expect.closeTo(1, 4)]);
  }
  expect(await decide({ request: request.text }, qs)).toEqual(out);
});

it("hands over what it was never taught, and whatever it isn't sure of", async () => {
  const eager = smallModel(madeUp({ intent: "show" })), shy = smallModel(madeUp({ intent: "show", cut: 1.1 }));
  expect(await trySmall(ask("something nice"), eager)).not.toBeNull();
  expect(await trySmall(ask("something nice"), shy)).toBeNull();
  // One widget by another, times and colors that aren't an exact setting, and nothing it was taught.
  for (const text of ["reviews next to the map", "how was last week", "something brighter"]) expect([text, await trySmall(ask(text), eager)]).toEqual([text, null]);
  expect(await trySmall(ask("something nice"), smallModel(madeUp({ intent: "beyond", cut: 0.3 })))).toBeNull();
  // A setting named along with something else is part of the answer.
  expect((await eager.decide({ request: "something nice for the last 90 days" }, questions(ask("something nice for the last 90 days"))))["setting:period"]).toMatchObject({ choice: "90 days" });
});

it("knows exact names before a model has loaded, and asks the server for the rest", async () => {
  const cant: Outcome = { kind: "cant", reason: "missing" }, server = vi.fn<Ask>(async () => cant), input = (text: string) => ({ text, deltas: [], last: [], version: 1 });
  const { promise, resolve } = Promise.withResolvers<ReturnType<typeof smallModel>>(), listen = smallFirst(promise, server, { place: "start" }), here = { catalog, tree };
  expect(await listen(input("show the reviews"), here)).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Reviews", after: "start" }] });
  expect(server).not.toHaveBeenCalled();
  expect(await listen(input("something nice"), here)).toBe(cant);
  resolve(smallModel(madeUp({ intent: "show" })));
  await vi.waitFor(async () => expect(await listen(input("something nice"), here)).not.toBe(cant));
  server.mockClear();
  await listen(input("something nice"), here);
  expect(server).not.toHaveBeenCalled();
  expect(await listen(input("something nice"))).toBe(cant); // without the screen, it can't know
});

it("reads a screen's options before it takes requests, and leaves them to the server until then", async () => {
  const model = smallModel(madeUp({ intent: "show" })), read = vi.fn(model.decide), cant: Outcome = { kind: "cant", reason: "missing" }, listen = smallFirst(Promise.resolve({ ...model, decide: read }), async () => cant), input = { text: "something nice", deltas: [], last: [], version: 1 };
  listen.prepare!({ catalog, tree });
  expect(await listen(input, { catalog, tree })).toBe(cant);
  await vi.waitFor(async () => expect(await listen(input, { catalog, tree })).not.toBe(cant));
  expect(read.mock.calls[0]![0]).toMatchObject({ request: "anything" });
});

it("a model that can't be loaded costs nothing but a message", async () => {
  const says = vi.spyOn(console, "error").mockImplementation(() => {}), server = vi.fn<Ask>(async () => ({ kind: "same", label: "x" })), listen = smallFirst(Promise.reject(new Error("offline")), server);
  expect(await listen({ text: "something nice", deltas: [], last: [], version: 1 }, { catalog, tree })).toEqual({ kind: "same", label: "x" });
  expect(says).toHaveBeenCalled();
  says.mockRestore();
});

it("knows which part of a longer request the verb belongs to", async () => {
  const { decide } = smallModel(madeUp()), qs = questions(ask("the map")), answer = (state: object) => decide(state, qs).then((a) => a.intent);
  expect(await answer({ request: "the map", "part of": "hide the reviews and the map" })).toEqual(await answer({ request: "hide the map" }));
  expect(await interpret(ask("hide the map and the reviews"), async (state, asked) => { const text = (state as { request: string }).request; return smallModel(madeUp({ intent: /hide/.test(text) ? "remove" : "other" })).decide(state, asked); }, { act: 0, ask: 0 })).not.toMatchObject({ ops: [{ op: "insert" }] });
});

it("hands over what may be about the pages", async () => {
  const node = { id: "map", type: "Map", size: "m" as const, props: {} }, paged = defineCatalog({ ...catalog, base: undefined, pages: { sales: { base: { density: "comfortable", nodes: [node] } }, stock: { base: { density: "comfortable", nodes: [node] } } } });
  const eager = smallModel(madeUp({ intent: "show" })), here = { catalog: paged, tree: { ...tree, pills: ["sales", "stock"] } };
  expect(await trySmall({ text: "where do i go to pack things", ...here }, eager)).toBeNull();
  expect(await trySmall({ text: "anything nice from the customers", ...here }, eager)).not.toBeNull();
});
