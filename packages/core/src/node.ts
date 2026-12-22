/** Runs Malleabo's handlers in Express, Fastify, Koa or plain Node, which don't use web Requests. */

/** The parts of Node's own request and response that are used, so this package needs no Node types. */
interface Incoming extends AsyncIterable<Uint8Array | string> {
  method?: string;
  url?: string;
  /** Express: the full path, when `url` has had the router's prefix removed. */
  originalUrl?: string;
  headers: Record<string, string | string[] | undefined>;
  /** Express: the body, if `express.json()` has read it already. */
  body?: unknown;
}
interface Outgoing {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

const MAX_BODY = 512_000;
const originals = new WeakMap<Request, object>();

/** The Node or Express request behind the one a handler was given, so `user` can read `req.session` or `req.user`. */
export function nodeRequest<Req extends object>(request: Request): Req {
  const original = originals.get(request);
  if (!original) throw new Error("This request didn't come through toNode.");
  return original as Req;
}

/**
 * `app.all("/api/malleabo", toNode(createHandler({ ... })))`. Works before or after `express.json()`.
 * Errors go to `next`, or become a 500 without it.
 */
export function toNode(handler: (request: Request) => Promise<Response>) {
  return async (req: Incoming, res: Outgoing, next?: (error: unknown) => void): Promise<void> => {
    try {
      const method = req.method ?? "GET", headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (value !== undefined && !name.startsWith(":")) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      let body: string | undefined;
      if (method !== "GET" && method !== "HEAD") {
        if (req.body !== undefined) body = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
        else {
          const text = new TextDecoder();
          let size = 0;
          body = "";
          for await (const chunk of req) {
            if ((size += chunk.length) > MAX_BODY) {
              res.statusCode = 413;
              res.end();
              return;
            }
            body += typeof chunk === "string" ? chunk : text.decode(chunk, { stream: true });
          }
        }
      }
      const request = new Request(new URL(req.originalUrl ?? req.url ?? "/", "http://localhost"), { method, headers, ...(body !== undefined && { body }) });
      originals.set(request, req);
      const response = await handler(request);
      res.statusCode = response.status;
      response.headers.forEach((value, name) => res.setHeader(name, value));
      res.end(await response.text());
    } catch (error) {
      if (next) return next(error);
      console.error(error);
      res.statusCode = 500;
      res.end();
    }
  };
}
