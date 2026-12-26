# @malleabo/ai

Turns a user's request into catalog-checked layout edits, suggestions, or a refusal. A decision model picks from choices; it doesn't generate UI code.

```sh
npm install @malleabo/ai @malleabo/core
```

In the browser, pass `httpAsk("/api/ask")` from `@malleabo/ai` to `useMalleabo`. On your server, mount a POST handler:

```ts
import { matchWords } from "@malleabo/ai";
import { createAskHandler } from "@malleabo/ai/server";
import { catalog } from "./catalog.js";
import { getSession } from "./auth.js";

export const POST = createAskHandler({
  catalog,
  decide: matchWords, // Key-free word matching for development.
  user: async (request) => (await getSession(request))?.userId ?? null,
});
```

Use `clefApi`, `clef`, `jev`, or `gemini` from `@malleabo/ai/server` for hosted decisions, or provide your own decider. Keep provider credentials on the server. Set `access` to the same rules used by your save endpoint and `allow` to enforce request limits.

See [models, browser-first fallback, and catalog descriptions](https://github.com/malleabo/malleabo/blob/main/docs/asking.md).
