/**
 * A small model that runs where the user is: no server, no key, a few milliseconds. It knows less than a hosted
 * decision model, so it is asked first and only counts when it is sure. The `model` repo trains it.
 */
import { NAV } from "./pages.js";
import type { Ask, Here } from "./ask.js";
import { beyond } from "./beyond.js";
import { interpret, type Answer, type Decider, type Outcome, type Question, type Request } from "./index.js";

/** Thrown by the small model for what it was never taught: pages, settings it can't match, one widget by another. */
class Beyond extends Error {}

export interface SmallModel {
  decide: Decider;
  /** How sure it has to be, measured when it was trained. */
  cut: number;
}

interface Header {
  tensors: Record<string, [shape: number[], offset: number]>;
  vocab: string[];
  intents: string[];
  layers: number;
  heads: number;
  max: number;
  cut: number;
  scale: [number, number];
  mix: [number, number];
  none: [missing: number, absent: number, unsaid: number];
}
/** A text as the network sees it: one vector for all of it, and one for each word, both of length 1. */
interface Read { whole: Float32Array; words: Float32Array[] }

const SCREENS = ["compact", "roomy", "undo", "clear"];
/** Words about the time or the looks. If the app has settings for those, half an answer would be a wrong one. */
const SETS = /\b(days?|weeks?|weekly|months?|monthly|quarters?|years?|yearly|today|yesterday|since|theme|colou?rs?|mode|darke?r?|lighte?r?|bright(er)?)\b/;
const LISTS = /\b(and|then|plus)\b/;
/** Commas list things in "reviews, map, low stock", but not in "too tiny, enlarge it". */
const several = (text: string) => { const parts = text.split(/[,;]/).map((t) => t.trim()).filter(Boolean); return LISTS.test(text) || (parts.length > 1 && parts.every((t) => t.split(/\s+/).length <= 4 && !/\b(it|this|that|these|those|too|please|thanks|hey|hi|ok|no|yes)\b/.test(t))); };
const VERB = /^(?:(?:please|can you|could you|just) )*((?:hide|remove|delete|drop|lose|ditch|get rid of|take off|shrink|enlarge|expand|show|add) )/;

const plainly = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
const erf = (x: number) => { const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x < 0 ? -y : y; };
function softmax(z: number[]): number[] {
  const top = Math.max(...z), e = z.map((v) => Math.exp(v - top)), sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}
function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}
function unit(v: Float32Array): Float32Array {
  const s = Math.sqrt(dot(v, v)) || 1;
  return v.map((x) => x / s);
}

/** Reads a file made by `export.py` in the `model` repo. */
export function smallModel(buffer: ArrayBuffer): SmallModel {
  const size = new DataView(buffer).getUint32(0, true), at = 4 + size, H = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size))) as Header;
  const tensors = new Map(Object.entries(H.tensors).map(([name, [shape, offset]]) => {
    const [rows = 0, cols] = shape;
    if (cols === undefined) return [name, new Float32Array(buffer, at + offset, rows)];
    // Matrices are stored as one scale per row, then 8-bit whole numbers.
    const scale = new Float32Array(buffer, at + offset, rows), whole = new Int8Array(buffer, at + offset + rows * 4, rows * cols), w = new Float32Array(rows * cols);
    for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) w[i] = whole[i]! * scale[r]!;
    return [name, w];
  }));
  const T = (name: string) => { const t = tensors.get(name); if (!t) throw new Error(`The model file has no "${name}"`); return t; };
  const vocab = new Map(H.vocab.map((t, i) => [t, i])), D = T("bert.embeddings.LayerNorm.weight").length;

  /** Words to pieces, the way BERT does it. */
  function pieces(text: string): number[] {
    const words = text.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase().replace(/[\p{Cc}\p{Cf}]/gu, (c) => (/\s/.test(c) ? " " : "")).replace(/[\p{P}$+<=>^`|~]/gu, " $& ").split(/\s+/).filter(Boolean), out: number[] = [];
    for (const w of words) {
      const own: number[] = [];
      for (let i = 0; i < w.length; ) {
        let j = w.length;
        while (j > i && !vocab.has((i ? "##" : "") + w.slice(i, j))) j--;
        if (j === i) { own.splice(0, Infinity, vocab.get("[UNK]")!); break; }
        own.push(vocab.get((i ? "##" : "") + w.slice(i, j))!);
        i = j;
      }
      out.push(...own);
    }
    return [vocab.get("[CLS]")!, ...out.slice(0, H.max - 2), vocab.get("[SEP]")!];
  }

  function linear(x: Float32Array, name: string): Float32Array {
    const w = T(`${name}.weight`), b = T(`${name}.bias`), out = b.length, n = w.length / out, rows = x.length / n, y = new Float32Array(rows * out);
    for (let r = 0; r < rows; r++)
      for (let o = 0; o < out; o++) {
        let s = b[o]!, i = r * n, k = o * n;
        for (const end = k + n; k < end; k += 4, i += 4) s += x[i]! * w[k]! + x[i + 1]! * w[k + 1]! + x[i + 2]! * w[k + 2]! + x[i + 3]! * w[k + 3]!;
        y[r * out + o] = s;
      }
    return y;
  }
  function norm(x: Float32Array, name: string): Float32Array {
    const g = T(`${name}.weight`), b = T(`${name}.bias`);
    for (let r = 0; r < x.length; r += D) {
      let m = 0, v = 0;
      for (let i = 0; i < D; i++) m += x[r + i]!;
      m /= D;
      for (let i = 0; i < D; i++) v += (x[r + i]! - m) ** 2;
      v = Math.sqrt(v / D + 1e-12);
      for (let i = 0; i < D; i++) x[r + i] = ((x[r + i]! - m) / v) * g[i]! + b[i]!;
    }
    return x;
  }
  const add = (x: Float32Array, y: Float32Array) => { for (let i = 0; i < x.length; i++) x[i]! += y[i]!; return x; };
  function attend(x: Float32Array, name: string): Float32Array {
    const q = linear(x, `${name}.self.query`), k = linear(x, `${name}.self.key`), v = linear(x, `${name}.self.value`), n = x.length / D, d = D / H.heads, y = new Float32Array(x.length), z = new Array<number>(n);
    for (let h = 0; h < D; h += d)
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) { let s = 0; for (let c = h; c < h + d; c++) s += q[i * D + c]! * k[j * D + c]!; z[j] = s / Math.sqrt(d); }
        softmax(z).forEach((p, j) => { for (let c = h; c < h + d; c++) y[i * D + c]! += p * v[j * D + c]!; });
      }
    return linear(y, `${name}.output.dense`);
  }
  /** The average over all pieces, and one row for each piece. */
  function encode(text: string): { mean: Float32Array; rows: Float32Array } {
    const ids = pieces(text), n = ids.length, words = T("bert.embeddings.word_embeddings.words"), up = T("bert.embeddings.word_embeddings.up"), R = up.length / D, place = T("bert.embeddings.position_embeddings.weight");
    let x: Float32Array = new Float32Array(n * D);
    ids.forEach((id, t) => {
      for (let r = 0; r < R; r++) { const a = words[id * R + r]!; for (let i = 0; i < D; i++) x[t * D + i]! += a * up[r * D + i]!; }
      for (let i = 0; i < D; i++) x[t * D + i]! += place[t * D + i]!;
    });
    norm(x, "bert.embeddings.LayerNorm");
    for (let l = 0; l < H.layers; l++) {
      const L = `bert.encoder.layer.${l}`;
      x = norm(add(attend(x, `${L}.attention`), x), `${L}.attention.output.LayerNorm`);
      const h = linear(x, `${L}.intermediate.dense`);
      for (let i = 0; i < h.length; i++) h[i]! *= 0.5 * (1 + erf(h[i]! / Math.SQRT2));
      x = norm(add(linear(h, `${L}.output.dense`), x), `${L}.output.LayerNorm`);
    }
    const mean = new Float32Array(D);
    for (let i = 0; i < x.length; i++) mean[i % D]! += x[i]! / n;
    return { mean, rows: x };
  }
  /** Each word on its own, without the marks at both ends. */
  function apart(rows: Float32Array): Float32Array[] {
    const all = linear(rows.subarray(D, rows.length - D), "word"), d = T("word.bias").length;
    return Array.from({ length: all.length / d }, (_, i) => unit(all.subarray(i * d, (i + 1) * d)));
  }

  /** Options stay the same from one request to the next, so each is read once. */
  const known = new Map<string, Read>();
  async function read(texts: string[]): Promise<Read[]> {
    let since = Date.now();
    for (const text of texts) {
      if (known.has(text)) continue;
      if (known.size > 2000) known.clear();
      // The first time there may be a hundred of them. Let the page breathe in between.
      if (Date.now() - since > 12) { await new Promise((r) => setTimeout(r)); since = Date.now(); }
      const { mean, rows } = encode(text);
      known.set(text, { whole: unit(linear(mean, "option")), words: apart(rows) });
    }
    return texts.map((t) => known.get(t) ?? { whole: unit(linear(encode(t).mean, "option")), words: apart(encode(t).rows) });
  }

  const decide: Decider = async (state, questions) => {
    const about = state as { request: string; "part of"?: string }, { intent, widget, target } = questions;
    if (questions.menu) throw new Beyond(); // it never learned about pages
    if (questions.helps) return {}; // it can't tell, and only acts when it is sure of the rest
    if (intent?.type !== "choice" || widget?.type !== "choice" || questions.mover) throw new Beyond();
    // "the map", in "hide the reviews and the map"
    const said = (about["part of"] !== undefined && !VERB.test(about.request.toLowerCase()) ? (VERB.exec(about["part of"].toLowerCase())?.[1] ?? "") : "") + about.request, low = plainly(said);
    if (questions.page && NAV.test(low)) throw new Beyond();
    /** The settings they name in so many words. */
    const set = new Map(Object.entries(questions).flatMap(([name, q]) => {
      const value = q.type === "choice" && name.startsWith("setting:") ? Object.keys(q.criteria).find((k) => !k.startsWith("(") && low.includes(plainly(q.criteria[k]!))) : undefined;
      return value === undefined ? [] : [[name, value] as const];
    })), rest = [...set.values()].reduce((left, v) => left.replace(plainly(v), "  "), low);
    if (Object.keys(questions).some((name) => name.startsWith("setting:")) && SETS.test(rest)) throw new Beyond();

    // Telling "why are refunds up" from "show refunds" takes a larger model.
    if (beyond(said)) throw new Beyond();

    const { mean, rows } = encode(said), words = apart(rows), asks = { widget: unit(linear(mean, "ask_widget")), value: unit(linear(mean, "ask_value")) };
    /** How well each option fits, the way it was trained: as a whole, and word by word. */
    const fit = async (texts: string[], as: "widget" | "value") => (await read(texts)).map((o) => {
      const late = words.length ? words.reduce((s, w) => s + (o.words.length ? Math.max(...o.words.map((x) => dot(w, x))) : -1), 0) / words.length : 0, i = as === "widget" ? 0 : 1;
      return (dot(asks[as], o.whole) + H.mix[i] * late) * Math.exp(H.scale[i]);
    });
    const answer = (options: string[], chances: number[]): Answer => ({ type: "choice", choice: options[chances.indexOf(Math.max(...chances))]!, probabilities: Object.fromEntries(options.map((o, i) => [o, chances[i]!])) });
    const only = (option: string): Answer => ({ type: "choice", choice: option, probabilities: { [option]: 1 } });

    const p = softmax([...linear(mean, "intent")]), chance = (name: string) => p[H.intents.indexOf(name)] ?? 0, out: Record<string, Answer> = {};
    // What is beyond this model counts for nothing, so it makes every other answer less sure.
    const whole = SCREENS.reduce((s, k) => s + chance(k), 0), kinds = Object.keys(intent.criteria);
    out.intent = answer(kinds, kinds.map((k) => (k === "screen" ? whole : chance(k))));
    const listed = Object.keys(widget.criteria).filter((k) => k !== "missing");
    out.widget = answer([...listed, "missing"], softmax([...(await fit(listed.map((k) => widget.criteria[k]!), "widget")), H.none[0]]));
    if (target?.type === "choice") {
      const ids = Object.keys(target.criteria).filter((k) => !k.startsWith("("));
      out.target = answer([...ids, "(absent)", "(that)"], softmax([...(await fit(ids.map((k) => target.criteria[k]!), "widget")), H.none[1], linear(mean, "points")[0]!]));
    }
    const likely = (type: string) => listed.reduce((s, k, i) => s + (k === type || k.startsWith(`${type}: `) ? (chanceOf(out.widget, listed[i]!)) : 0), 0);

    for (const [name, q] of Object.entries(questions)) {
      if (Object.hasOwn(out, name)) continue;
      if (q.type === "noul") { out[name] = { type: "noul", noul: name === "several" && several(about.request.toLowerCase()) ? 1 : 0 }; continue; }
      const options = Object.keys(q.criteria);
      if (name === "screen") { out[name] = answer(options, options.map((k) => (whole && SCREENS.includes(k) ? chance(k) / whole : 0))); continue; }
      if (name.startsWith("setting:")) { out[name] = only(set.get(name) ?? "(unsaid)"); continue; }
      const [type, prop] = name.split("."), unsaid = options.includes("(unsaid)") ? "(unsaid)" : options.includes("(none)") ? "(none)" : options[0]!;
      if (prop === undefined || likely(type!) < 0.02) { out[name] = only(unsaid); continue; }
      const values = options.filter((k) => !k.startsWith("(")), label = prop.replace(/(?<=[a-z0-9])(?=[A-Z])/g, " ").replace(/[_-]/g, " ").toLowerCase();
      // Numbers they typed themselves only leave the question whether they are about this.
      const typed = values.every((v) => low.includes(` ${v} `)), fits = typed ? [(await fit([`${label}: how many`], "value"))[0]!] : await fit(values.map((v) => `${label}: ${q.criteria[v]}`), "value");
      const all = softmax([...fits, H.none[2]]);
      out[name] = typed ? answer([values[0]!, "(unsaid)"], all) : answer([...values, "(unsaid)"], all);
    }
    return out;
  };
  return { decide, cut: H.cut };
}
const chanceOf = (a: Answer | undefined, option: string) => (a?.type === "choice" ? (a.probabilities[option] ?? 0) : 0);

/** Fetches a model file. Do this once, after the page has loaded. */
export async function loadSmall(url: string): Promise<SmallModel> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Couldn't load the small model (${r.status})`);
  return smallModel(await r.arrayBuffer());
}

/** What the small model makes of a request, or null if it isn't sure of all of it. Without a model, only exact names count. */
export async function trySmall(request: Request, model?: SmallModel): Promise<Outcome | null> {
  const { decide, cut } = model ?? { decide: () => Promise.reject(new Beyond()), cut: 1 };
  try {
    const out = await interpret(request, decide, { act: cut, ask: cut });
    return (out.kind === "do" && !out.unsure) || out.kind === "same" ? out : null;
  } catch (e) {
    if (e instanceof Beyond) return null;
    throw e;
  }
}

/** Reads this screen's options ahead of time, in small steps. The first request would otherwise have to wait for that. */
export const readAhead = async (here: Here, model: SmallModel): Promise<void> => void (await trySmall({ text: "anything", ...here }, model));

/**
 * Asks the small model first, and `then` for the rest. Until the model is ready, and if it can't be loaded, only
 * widgets, pages and settings called by their exact name are done here.
 *
 *     ask: smallFirst(loadSmall("/malleabo.bin"), httpAsk("/api/ask"))
 */
export function smallFirst(model: Promise<SmallModel>, then: Ask, { place }: Pick<Request, "place"> = {}): Ask {
  let ready: SmallModel | undefined, reading: Promise<unknown> = model;
  const settle = (turn: Promise<unknown>) => turn.then(async () => { if (reading === turn) ready = await model; }, (e: unknown) => console.error(e));
  void settle(reading);
  return Object.assign(
    async (...[input, here]: Parameters<Ask>) => (here && (await trySmall({ text: input.text, last: input.last, ...here, ...(place && { place }) }, ready))) || then(input, here),
    { prepare(here: Here) { ready = undefined; void settle((reading = model.then((m) => readAhead(here, m)))); } },
  );
}
