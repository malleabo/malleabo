import { expect, it, vi } from "vitest";
import { defineCatalog, propose } from "@malleabo/core";
import { patchTool, route } from "../src/index.js";

const catalog = defineCatalog({ version: 1, widgets: { Kpi: { about: "One number", sizes: ["s"], props: {}, defaults: {} } } });

it("patch_ui returns the new widgets, and errors a model can act on", async () => {
  const tool = patchTool((ops) => propose(catalog, [], ops));
  expect(await tool.execute({ why: "x", ops: [{ op: "insert", id: "k", type: "Kpi" }] })).toMatchObject({ widgets: [{ id: "k" }] });
  await expect(tool.execute({ why: "x", ops: [{ op: "insert", id: "k", type: "Nope" }] })).rejects.toThrow(/not in version 1/);
});

it("with a catalog, patch_ui offers only the widgets in it", () => {
  expect(JSON.stringify(patchTool(() => ({ density: "compact", nodes: [] }), catalog).inputSchema)).toContain('"type":{"enum":["Kpi"]}');
});

it("route pays for the large model only when the local one declines", async () => {
  const remote = vi.fn(async () => "big");
  const ask = route((t) => (t === "easy" ? "small" : null), remote);
  expect(await ask("easy")).toEqual({ reply: "small", by: "local" });
  expect(remote).not.toHaveBeenCalled();
  expect(await ask("hard")).toEqual({ reply: "big", by: "remote" });
});
