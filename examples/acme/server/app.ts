import { matchWords } from "@malleabo/ai";
import { clefApi, createAskHandler } from "@malleabo/ai/server";
import { memoryStore } from "@malleabo/core";
import { createHandler } from "@malleabo/core/http";
import { nodeRequest, toNode } from "@malleabo/core/node";
import express, { type Request, type RequestHandler } from "express";
import { catalog } from "../src/catalog";
import { access, type User } from "./access";

// A stand-in for your session: ?user=bo, or a cookie. Ana works in finance and Bo in the warehouse.
const USERS: Record<string, User> = { ana: { id: "ana", role: "finance" }, bo: { id: "bo", role: "warehouse" } };
const session = (req: Request): User | undefined => USERS[/\buser=(\w+)/.exec(req.headers.cookie ?? "")?.[1] ?? ""];

export const app = express();
app.use(express.json());

/* ---------- Malleabo's two routes ---------- */

// Both handlers check `user` first, so `access` only runs for someone who is signed in.
const signedIn = (request: globalThis.Request) => session(nodeRequest<Request>(request));
const shared = {
  catalog,
  user: (request: globalThis.Request) => signedIn(request)?.id ?? null,
  access: (request: globalThis.Request) => access.manifest(signedIn(request)!),
};
// memoryStore forgets everything on restart. Use postgresStore, or your own DeltaStore.
app.all("/api/malleabo", toNode(createHandler({ ...shared, app: "acme", store: memoryStore() })));

// The token stays here, on the server. Without an account, matchWords stands in for the model. It only matches words.
const { CF_ACCOUNT, CF_TOKEN } = process.env;
const decide = CF_ACCOUNT && CF_TOKEN ? clefApi({ account: CF_ACCOUNT, token: CF_TOKEN }) : matchWords;
app.post("/api/ask", toNode(createAskHandler({ ...shared, decide, about: "Dashboard of a small company" })));

/* ---------- Acme's own data, behind the same rule ---------- */

const guard = (widget: string, props: (req: Request) => Record<string, unknown> = () => ({})): RequestHandler => (req, res, next) => {
  const user = session(req);
  if (!user) res.status(401).json({ error: "Sign in first." });
  else if (!access.allows(user, widget, props(req))) res.status(403).json({ error: "You can't see this." });
  else next();
};
const STATS: Record<string, number> = { revenue: 1200, shipments: 34, returns: 2 };
const INVOICES = [{ no: 1, customer: "Lind", total: 120, status: "paid" }, { no: 2, customer: "Park", total: 80, status: "overdue" }];

app.get("/api/me", (req, res) => void res.json(session(req) ?? null));
app.get("/api/stat", guard("Stat", (req) => ({ metric: req.query.metric })), (req, res) => void res.json({ value: STATS[String(req.query.metric)] }));
app.get("/api/invoices", guard("Invoices", (req) => ({ status: req.query.status })), (req, res) => void res.json(INVOICES.filter((i) => req.query.status === "all" || i.status === req.query.status)));
app.get("/api/salaries", guard("Salaries"), (_req, res) => void res.json([{ name: "Ana", pay: 5000 }, { name: "Bo", pay: 4200 }]));
