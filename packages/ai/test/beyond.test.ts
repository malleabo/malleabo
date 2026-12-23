import { expect, it } from "vitest";
import { defineCatalog, resolve } from "@malleabo/core";
import { beyond } from "../src/beyond.js";
import { interpret, type Answer, type Decider } from "../src/index.js";

it("tells jobs and reasons from things to look at", () => {
  for (const text of ["refund order 1042", "print a shipping label for mrs patel", "please email the football club", "order 50 more candles", "shut down T7 now", "download as excel"]) expect([text, beyond(text)]).toEqual([text, "job"]);
  for (const text of ["why did sales drop on tuesday", "should we close on mondays", "how can i get more people to buy", "what will revenue be next month", "is it worth buying a second press"]) expect([text, beyond(text)]).toEqual([text, "why"]);
  for (const text of ["refund requests", "call times bigger", "phone log", "orders", "order list first", "how do i see the orders", "what's due next week", "how many orders shipped", "print jobs", "cancelled bookings", "tell me about refunds", "want to send my best customers a card, who are they", "how are we doing"]) expect([text, beyond(text)]).toEqual([text, undefined]);
});

const catalog = defineCatalog({ version: 1, widgets: {
  Sales: { about: "Sales per day", sizes: ["m"], props: {}, defaults: {} },
  Reruns: { about: "Jobs that had to be done again, with the reasons", sizes: ["m"], props: {}, defaults: {} },
} });
const ask = (text: string, widget: string, show: number, other: number) => {
  const pick = (options: Record<string, number>): Answer => ({ type: "choice", choice: Object.keys(options)[0]!, probabilities: options });
  const decide: Decider = async (_, qs) => Object.fromEntries(Object.entries(qs).map(([k, q]) => [k, q.type === "noul" ? { type: "noul", noul: 0 } : pick(k === "intent" ? { show, other } : k === "widget" ? { [widget]: 0.95, missing: 0.05 } : { [Object.keys(q.criteria).at(-1)!]: 1 })]));
  return interpret({ text, catalog, tree: { ...resolve(catalog, []).tree, nodes: [] } }, decide);
};

it("declines a job, and offers a widget for a reason instead of showing it", async () => {
  expect(await ask("refund order 1042", "Sales", 0.6, 0.3)).toEqual({ kind: "cant", reason: "off-topic" });
  expect(await ask("why did sales drop", "Sales", 0.6, 0.3)).toMatchObject({ kind: "ask", options: [{ ops: [{ op: "insert", type: "Sales" }] }] });
  // Reasons are what this one shows, and here the model has no doubt.
  expect(await ask("why do we redo jobs", "Reruns", 0.6, 0.3)).toMatchObject({ kind: "do", ops: [{ type: "Reruns" }] });
  expect(await ask("why not show me sales", "Sales", 0.95, 0.02)).toMatchObject({ kind: "do", ops: [{ type: "Sales" }] });
});
