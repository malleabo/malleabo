/** The route that turns a user's words into a change. It holds the model's key and applies the user's access. */
import { openPage, resolve, restrict, type Catalog, type Delta, type Grants } from "@malleabo/core";
import { interpret, LIMITS, type Decider, type Limits, type Outcome } from "./index.js";

/** Sends what the user typed, with their saved edits, and gets back what to do. */
export type Ask = (input: { text: string; deltas: readonly Delta[]; last: readonly string[]; version: number; page?: string }) => Promise<Outcome>;

export interface AskHandlerOptions {
  catalog: Catalog;
  decide: Decider;
  /** Read the user from your session. Return null when signed out, so strangers can't spend your model budget. */
  user(request: Request): Promise<string | null> | string | null;
  /** The same rule as in `createHandler`. The model is only ever offered what this user may have. */
  access?(request: Request): Promise<Grants> | Grants;
  /** Return false to turn a request away, for example past a daily limit. */
  allow?(user: string, request: Request): Promise<boolean> | boolean;
  /** What your app is, in a few words, such as "Dashboard of an online shop". */
  about?: string;
  /** Where a new widget goes when the user doesn't say. Defaults to "end". */
  place?: "start" | "end";
  limits?: Limits;
}

const MAX_BODY = 256_000, MAX_TEXT = 500;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isDelta = (d: unknown): d is Delta => record(d) && typeof d.id === "string" && typeof d.base === "number" && Array.isArray(d.ops);

function parse(body: string): Parameters<Ask>[0] | null {
  try {
    const b: unknown = JSON.parse(body);
    if (!record(b) || typeof b.text !== "string" || !b.text.trim() || b.text.length > MAX_TEXT || typeof b.version !== "number") return null;
    if (!Array.isArray(b.deltas) || !b.deltas.every(isDelta) || !Array.isArray(b.last) || !b.last.every((x) => typeof x === "string") || !["undefined", "string"].includes(typeof b.page)) return null;
    return { text: b.text.trim(), deltas: b.deltas, last: b.last, version: b.version, ...(typeof b.page === "string" && { page: b.page }) };
  } catch {
    return null;
  }
}

/**
 * Handles POST. It changes and saves nothing: the browser applies the result, which is checked again when saved.
 * The edits come from the browser because they may only live there. Wrong ones can only spoil the sender's own answer.
 */
export function createAskHandler({ catalog, decide, user, access, allow, about, place, limits = LIMITS }: AskHandlerOptions) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return json(405, { error: "Method not allowed." });
    const id = await user(request);
    if (!id) return json(401, { error: "Sign in first." });
    if (!request.headers.get("content-type")?.startsWith("application/json")) return json(415, { error: "Send JSON." });
    const text = await request.text(), input = text.length <= MAX_BODY ? parse(text) : null;
    if (!input) return json(400, { error: "That isn't a valid request." });
    if (input.version !== catalog.version) return json(422, { error: "The app was updated. Reload and try again." });
    let mine = access ? restrict(catalog, await access(request)) : catalog;
    try {
      mine = openPage(mine, input.page);
    } catch {
      return json(422, { error: "That page isn't available." });
    }
    if (allow && !(await allow(id, request))) return json(429, { error: "You've reached the limit for now. Try again later." });
    try {
      return json(200, await interpret({ text: input.text, catalog: mine, tree: resolve(mine, input.deltas).tree, last: input.last, ...(about && { about }), ...(place && { place }) }, decide, limits));
    } catch (e) {
      console.error(e);
      return json(502, { error: "That didn't go through. Try asking again." });
    }
  };
}

/** Asks the route made by `createAskHandler`. Pass it to `useMalleabo` as `ask`. */
export function httpAsk(url: string, send: typeof fetch = (...args) => fetch(...args)): Ask {
  return async (input) => {
    const r = await send(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const out: unknown = await r.json().catch(() => null);
    if (!r.ok || !record(out)) throw new Error(record(out) && typeof out.error === "string" ? out.error : `Request failed (${r.status})`);
    return out as unknown as Outcome; // from our own route, and every op is checked again before it is applied
  };
}
