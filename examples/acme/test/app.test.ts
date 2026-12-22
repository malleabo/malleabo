// @vitest-environment node
import type { Server } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Grants } from "@malleabo/core";
import { httpAccess, httpStore } from "@malleabo/core/http";
import { httpAsk } from "@malleabo/ai";
import { app } from "../server/app";

let server: Server, site: string;
beforeAll(() => new Promise<void>((done) => { server = app.listen(0, () => { const at = server.address(); site = `http://localhost:${typeof at === "object" && at ? at.port : 0}`; done(); }); }));
afterAll(() => new Promise((done) => server.close(done)));
const as = (user: string): typeof fetch => (url, init) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), cookie: `user=${user}` } });
const status = async (user: string, path: string) => (await as(user)(site + path)).status;
const key = { app: "acme", user: "ignored" };

it("guards data with the same rule as the screen", async () => {
  expect([await status("ana", "/api/salaries"), await status("bo", "/api/salaries"), await status("", "/api/salaries")]).toEqual([200, 403, 401]);
  expect([await status("bo", "/api/stat?metric=shipments"), await status("bo", "/api/stat?metric=revenue"), await status("bo", "/api/stat")]).toEqual([200, 403, 403]);
  const grants: Grants = await httpAccess(`${site}/api/malleabo`, as("bo"))();
  expect(grants).toEqual({ Stat: { metric: ["shipments", "returns"] } });
});

it("saves edits per user, and refuses what they may not have", async () => {
  const ana = httpStore(`${site}/api/malleabo`, as("ana")), bo = httpStore(`${site}/api/malleabo`, as("bo"));
  const salaries = { id: "x", base: 1, why: "Pay", ops: [{ op: "insert" as const, id: "pay", type: "Salaries" }] };
  await ana.append(key, salaries, null);
  await expect(bo.append(key, salaries, null)).rejects.toThrow(/not in version/);
  expect([(await ana.list(key)).length, (await bo.list(key)).length]).toEqual([1, 0]);
});

it("answers requests, and only from what the user may have", async () => {
  const ask = (user: string, text: string) => httpAsk(`${site}/api/ask`, as(user))({ text, deltas: [], last: [], version: 1 });
  expect(await ask("bo", "show returns")).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Stat", props: { metric: "returns" } }] });
  expect(await ask("ana", "hide salaries")).toMatchObject({ kind: "do", ops: [{ op: "remove", id: "salaries" }] });
  expect(JSON.stringify(await ask("bo", "show salaries"))).not.toMatch(/salar/i);
});
