import type { Catalog, Op, Tree } from "@malleabo/core";

/** A tool in the shape most model APIs accept: name, description, JSON Schema. */
export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: any): Promise<unknown>;
}

/**
 * The one tool that lets a model change the UI. `commit` validates, so a bad op comes back as an error it can fix.
 * Pass the user's catalog (`ui.catalog`) to name only the widgets they may have.
 */
export function patchTool(commit: (ops: Op[], why: string) => Promise<Tree> | Tree, catalog?: Catalog): Tool {
  return {
    name: "patch_ui",
    description: "Change this user's screen. Ops apply in order, all or nothing.",
    inputSchema: {
      type: "object",
      required: ["why", "ops"],
      properties: {
        why: { type: "string", description: 'Short label for this change, e.g. "Add low stock list"' },
        ops: {
          type: "array",
          items: {
            type: "object",
            required: ["op"],
            properties: {
              op: { enum: ["insert", "set", "move", "remove", "density"] },
              id: { type: "string" },
              type: catalog ? { enum: Object.keys(catalog.widgets) } : { type: "string" },
              props: { type: "object" },
              size: { enum: ["s", "m", "l"] },
              after: { type: "string", description: 'id of a widget, or "start"; omit for the end' },
              prop: { type: "string", description: 'For set: a prop name, "title" or "size"' },
              value: {},
            },
          },
        },
      },
    },
    execute: async ({ ops, why }) => ({ widgets: (await commit(ops, String(why ?? "Change").slice(0, 90))).nodes }),
  };
}

/** Pass the user's own catalog and screen (`ui.catalog`, `ui.tree`), so the model never hears of anything they may not have. */
export function systemPrompt(catalog: Catalog, tree: Tree, about = "an app"): string {
  return `You are the assistant inside ${about}. CURRENT UI is the user's screen, and you reshape it for them with patch_ui as you talk.
Use only widgets, props and sizes in the catalog. Change only what they ask for, and prefer set over remove plus insert.
Sizes on a 12 column grid: s=3, m=6, l=12. If the catalog can't do something, say so and offer the nearest thing.
Reply in one or two plain sentences, without describing JSON or tools.
CATALOG: ${JSON.stringify(catalog.widgets)}
CURRENT UI: ${JSON.stringify(tree)}`;
}

/** What a small local model returns: a reply if it is sure, or null to pass the request on. */
export type Local = (text: string) => Promise<string | null> | string | null;
export type Remote = (text: string) => Promise<string>;

/** Tries the free local model first and pays for the large one only when it declines. */
export function route(local: Local, remote: Remote) {
  return async (text: string): Promise<{ reply: string; by: "local" | "remote" }> => {
    const reply = await local(text);
    return reply === null ? { reply: await remote(text), by: "remote" } : { reply, by: "local" };
  };
}
