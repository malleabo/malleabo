/** The browser's half. It only knows the address of your route: the key stays on your server. */
import type { Delta } from "@malleabo/core";
import type { Outcome, Request } from "./index.js";

const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

/**
 * Sends what the user typed, with their saved edits, and gets back what to do. `here` is their catalog and screen,
 * for a model that runs in the browser. It isn't sent: your route works those out itself.
 */
export interface Ask {
  (input: { text: string; deltas: readonly Delta[]; last: readonly string[]; version: number; page?: string }, here?: Here): Promise<Outcome>;
  /** Called when a screen opens, so a model that runs in the browser can get ready before the first request. */
  prepare?(here: Here): void;
}
export type Here = Pick<Request, "catalog" | "tree">;

/** Asks the route made by `createAskHandler`. Pass it to `useMalleabo` as `ask`. */
export function httpAsk(url: string, send: typeof fetch = (...args) => fetch(...args)): Ask {
  return async (input) => {
    const r = await send(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const out: unknown = await r.json().catch(() => null);
    if (!r.ok || !record(out)) throw new Error(record(out) && typeof out.error === "string" ? out.error : `Request failed (${r.status})`);
    return out as unknown as Outcome; // from our own route, and every op is checked again before it is applied
  };
}
