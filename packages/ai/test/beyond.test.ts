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
} });
const ask = (text: string, helps: number, other = 0.3) => {
  const pick = (options: Record<string, number>): Answer => ({ type: "choice", choice: Object.keys(options)[0]!, probabilities: options });
  const decide: Decider = async (_, qs) => Object.fromEntries(Object.entries(qs).map(([k, q]) => [k, q.type === "noul" ? { type: "noul", noul: k === "helps" ? helps : 0 } : pick(k === "intent" ? { show: 0.9 - other, other } : k === "widget" ? { Sales: 0.95, missing: 0.05 } : { [Object.keys(q.criteria).at(-1)!]: 1 })]));
  return interpret({ text, catalog, tree: { ...resolve(catalog, []).tree, nodes: [] } }, decide);
};
const sales = [{ ops: [{ op: "insert", type: "Sales" }] }];

it("only shows a widget that answers the question", async () => {
  expect(await ask("sales please", 0.9)).toMatchObject({ kind: "do", ops: [{ op: "insert", type: "Sales" }] });
  expect(await ask("refund order 1042", 0.05)).toEqual({ kind: "cant", reason: "off-topic" });
  expect(await ask("what do we pay per ream", 0.05, 0)).toEqual({ kind: "cant", reason: "missing" });
  // In between, and for a reason, it may still be of use.
  expect(await ask("sales by region", 0.2)).toMatchObject({ kind: "ask", options: sales });
  expect(await ask("why did sales drop", 0.05)).toMatchObject({ kind: "ask", options: sales });
});
