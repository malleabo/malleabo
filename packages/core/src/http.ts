/** Connects the browser to your API. Built on fetch, Request and Response, so it runs in any modern framework. */
import { openPage, propose, restrict, StaleError, type Catalog, type Delta, type DeltaStore, type Grants } from "./index.js";

/** Most characters one request may hold. A delta is usually a few hundred. */
const MAX_BODY = 64_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export interface HandlerOptions {
  catalog: Catalog;
  store: DeltaStore;
  app: string;
  /** Read the user from your session. Return null when signed out. Never trust an id sent by the browser. */
  user(request: Request): Promise<string | null> | string | null;
  /** What this user may have, from `defineAccess(...).manifest`. Leave it out if everyone may have everything. */
  access?(request: Request): Promise<Grants> | Grants;
}

/** One route for GET, POST, PATCH and DELETE, as described in docs/save-api.md. Every new delta is checked against the catalog before it is saved. */
export function createHandler({ catalog, store, app, user, access }: HandlerOptions) {
  return async (request: Request): Promise<Response> => {
    const id = await user(request);
    if (!id) return json(401, { error: "Sign in first." });
    const key = { app, user: id };
    if (request.method === "GET") {
      if (!new URL(request.url).searchParams.has("access")) return json(200, await store.list(key));
      return access ? json(200, await access(request)) : json(404, { error: "This route has no access rules." });
    }
    if (request.method === "DELETE") {
      await store.undo(key);
      return json(200, { ok: true });
    }
    if (request.method !== "POST" && request.method !== "PATCH") return json(405, { error: "Method not allowed." });
    // Requiring JSON makes browsers send a CORS preflight, so another site can't post on the user's behalf.
    if (!request.headers.get("content-type")?.startsWith("application/json")) return json(415, { error: "Send JSON." });
    const text = await request.text();
    if (text.length > MAX_BODY) return json(413, { error: "That change is too large." });
    let body: any;
    try {
      body = JSON.parse(text);
    } catch {
      return json(400, { error: "That isn't valid JSON." });
    }
    if (request.method === "PATCH") {
      if (typeof body?.id !== "string" || typeof body?.off !== "boolean") return json(400, { error: "Send id and off." });
      await store.setOff(key, body.id, body.off);
      return json(200, { ok: true });
    }
    const { delta, seen } = body ?? {};
    if (typeof delta?.id !== "string" || delta.id.length > 64 || typeof delta.why !== "string" || (seen !== null && typeof seen !== "string") || !Array.isArray(delta.ops) || delta.ops.length > 100 || !["undefined", "string"].includes(typeof delta.page))
      return json(400, { error: "That isn't a valid delta." });
    if (delta.base !== catalog.version) return json(422, { error: "The app was updated. Reload and try again." });
    const mine = access ? restrict(catalog, await access(request)) : catalog, saved = await store.list(key);
    // The store checks this too, but an edit made for an older screen may not fit this one, and that isn't the reason.
    if ((saved.at(-1)?.id ?? null) !== seen) return json(409, { error: new StaleError().message });
    try {
      propose(openPage(mine, delta.page), saved, delta.ops);
    } catch (e) {
      return json(422, { error: (e as Error).message });
    }
    try {
      const clean: Delta = { id: delta.id, base: delta.base, why: delta.why.slice(0, 90), ...(delta.page !== undefined && { page: delta.page }), ops: delta.ops };
      await store.append(key, clean, seen);
    } catch (e) {
      if (e instanceof StaleError) return json(409, { error: e.message });
      throw e;
    }
    return json(200, { ok: true });
  };
}

async function ask(send: typeof fetch, url: string, method: string, body?: unknown) {
  const r = await send(url, { method, credentials: "same-origin", ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  if (r.status === 409) throw new StaleError();
  const out = await r.json().catch(() => null);
  if (!r.ok) throw new Error(out?.error ?? `Request failed (${r.status})`);
  return out;
}

/** Loads what the signed-in user may have from the same route as `httpStore`. Pass the result to `useMalleabo` as `access`. */
export function httpAccess(url: string, send: typeof fetch = (...args) => fetch(...args)): () => Promise<Grants> {
  return () => ask(send, `${url}${url.includes("?") ? "&" : "?"}access=1`, "GET");
}

/** A DeltaStore for the browser that talks to your server: createHandler, or any backend that follows docs/save-api.md. The server decides who the user is. */
export function httpStore(url: string, send: typeof fetch = (...args) => fetch(...args)): DeltaStore {
  const call = (method: string, body?: unknown) => ask(send, url, method, body);
  return {
    list: () => call("GET"),
    append: (_key, delta, seen) => call("POST", { delta, seen }),
    setOff: (_key, id, off) => call("PATCH", { id, off }),
    undo: () => call("DELETE"),
  };
}
