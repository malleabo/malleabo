// @vitest-environment node
import { createServer, type IncomingMessage, type Server } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { defineCatalog, memoryStore } from "../src/index.js";
import { createHandler, httpStore } from "../src/http.js";
import { nodeRequest, toNode } from "../src/node.js";

const catalog = defineCatalog({ version: 1, widgets: { Kpi: { about: "One number", sizes: ["s"], props: {}, defaults: {} } } });
const delta = { id: "a", base: 1, why: "Add ü", ops: [{ op: "insert" as const, id: "k", type: "Kpi" }] }, key = { app: "x", user: "x" };
let server: Server;
afterEach(() => new Promise((done) => server.close(done)));
/** `before` stands in for Express middleware such as express.json(). */
async function serve(handler: ReturnType<typeof toNode>, before: (req: IncomingMessage & { body?: unknown }) => Promise<void> = async () => {}) {
  server = createServer(async (req, res) => { await before(req); await handler(req, res); });
  await new Promise<void>((done) => server.listen(0, done));
  return `http://localhost:${(server.address() as { port: number }).port}/api/malleabo`;
}
const handler = () => createHandler({ catalog, store: memoryStore(), app: "shop", user: (request) => nodeRequest<{ session?: { id: string } }>(request).session?.id ?? request.headers.get("cookie") });

it("runs the save route on a plain Node server, whether or not the body was parsed first", async () => {
  for (const before of [undefined, async (req: IncomingMessage & { body?: unknown }) => { if (req.method === "GET") return; let s = ""; for await (const c of req) s += c; req.body = JSON.parse(s || "{}"); }]) {
    const store = httpStore(await serve(toNode(handler()), before), (url, init) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), cookie: "ana" } }));
    expect(await store.list(key)).toEqual([]);
    await store.append(key, delta, null);
    expect(await store.list(key)).toEqual([delta]);
    await expect(store.append(key, { ...delta, id: "b" }, null)).rejects.toThrow(/Another device/);
    if (!before) await new Promise((done) => server.close(done));
  }
});

it("lets `user` read what middleware put on the request, and turns away strangers", async () => {
  const url = await serve(toNode(handler()), async (req) => { if (req.url?.includes("in=1")) Object.assign(req, { session: { id: "bo" } }); });
  expect((await fetch(url)).status).toBe(401);
  expect((await fetch(`${url}?in=1`)).status).toBe(200);
});

it("limits the body, and answers 500 when the handler throws", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const url = await serve(toNode(async (request) => { await request.text(); throw new Error("down"); }));
  expect((await fetch(url, { method: "POST", body: "x" })).status).toBe(500);
  expect((await fetch(url, { method: "POST", body: "x".repeat(600_000) })).status).toBe(413);
});
