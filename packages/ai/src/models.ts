/** Hosted decision models. All of them take the same questions. Use these on a server: the keys are secret. */
import type { Answer, Decider, Question } from "./index.js";

const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

/** Reads a reply from outside. Throws if a question went unanswered or an answer isn't one of its options. */
export function readAnswers(reply: unknown, questions: Record<string, Question>): Record<string, Answer> {
  const body = record(reply) && record(reply.result) ? reply.result : reply, given = record(body) && record(body.answers) ? body.answers : {};
  const out: Record<string, Answer> = {};
  for (const [name, q] of Object.entries(questions)) {
    const a = Object.hasOwn(given, name) ? given[name] : undefined;
    if (q.type === "noul" && record(a) && typeof a.noul === "number") out[name] = { type: "noul", noul: a.noul };
    else if (q.type === "choice" && record(a) && typeof a.choice === "string" && Object.hasOwn(q.criteria, a.choice) && record(a.probabilities)) {
      const probabilities: Record<string, number> = {};
      for (const [option, p] of Object.entries(a.probabilities)) if (typeof p === "number" && Object.hasOwn(q.criteria, option)) probabilities[option] = p;
      out[name] = { type: "choice", choice: a.choice, probabilities };
    } else throw new Error(`The decision model didn't answer "${name}"`);
  }
  return out;
}

/** The build should have stopped this already. If it didn't, better no answer than a key that anyone can read. */
function onServer(name: string): void {
  if (typeof document !== "undefined") throw new Error(`${name} needs a secret key, so it only runs on a server. In the browser, use httpAsk from @malleabo/ai.`);
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Decision model: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

export type Clef = "clef-flash" | "clef" | "clef-2";

/** Cloudflare's models, through a Workers AI binding: `clef(env.AI)`. No key needed. */
export function clef(ai: { run(model: string, input: object): Promise<unknown> }, model: Clef = "clef-flash"): Decider {
  return async (state, questions) => readAnswers(await ai.run(`@cf/cloudflare/${model}`, { model, state, questions }), questions);
}

/** Cloudflare's models from any other server. */
export function clefApi({ account, token, model = "clef-flash" }: { account: string; token: string; model?: Clef }): Decider {
  onServer("clefApi");
  return async (state, questions) => readAnswers(await post(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/cloudflare/${model}`, { authorization: `Bearer ${token}` }, { model, state, questions }), questions);
}

/** TypeSafe's Jev. Name an exact version, because an alias can start answering differently. */
export function jev({ key, model = "jev-1.16.0" }: { key: string; model?: string }): Decider {
  onServer("jev");
  return async (state, questions) => readAnswers(await post("https://api.typesafe.ai/v1/systemone", { authorization: `Bearer ${key}` }, { model, state, questions }), questions);
}

/** Google's Gemini Decision. */
export function gemini({ key, model = "gemini-decision-2" }: { key: string; model?: string }): Decider {
  onServer("gemini");
  return async (state, questions) => readAnswers(await post("https://generativelanguage.googleapis.com/v1beta/decisions", { "x-goog-api-key": key }, { model, input: JSON.stringify(state), questions }), questions);
}
