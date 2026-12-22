/* Builds small apps against the built package, as a customer would: the key must never end up in a page. */
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = (contents, options) => build({ stdin: { contents, resolveDir: import.meta.dirname }, bundle: true, write: false, format: "esm", logLevel: "silent", ...options }).then((r) => r.outputFiles[0].text);
const models = 'import { clefApi, createAskHandler } from "@malleabo/ai/server"; console.log(clefApi({ account: "a", token: "t" }), createAskHandler);';

await assert.rejects(bundle(models, { platform: "browser" }), /No matching export .* "clefApi"/);
// Workers builds also count as "browser", so theirs has to come first.
for (const options of [{ platform: "node" }, { platform: "browser", conditions: ["workerd", "worker", "browser"] }, { platform: "neutral", conditions: ["edge-light"] }]) assert.match(await bundle(models, options), /api\.cloudflare\.com/);

const page = await bundle('import { httpAsk, matchWords } from "@malleabo/ai"; console.log(httpAsk("/api/ask"), matchWords);', { platform: "browser" });
assert.doesNotMatch(page, /api\.cloudflare\.com|authorization|Bearer/i);
console.log("bundles: models only build for servers");
