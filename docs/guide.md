# Add Malleabo to your app

This guide takes one screen you already have and lets each user change it by typing. Every step comes from a small app you can run: [`examples/acme`](../examples/acme).

```sh
npm install
npm run example   # then open the address it prints
```

It needs no account. Without one, a word matcher stands in for the AI model.

## How it fits together

```mermaid
flowchart LR
  subgraph Browser
    Bar["AskBar: the user types"] --> Hook["useMalleabo"]
    Hook --> Surface["Surface: draws your components"]
  end
  subgraph Your server
    Ask["POST /api/ask"]
    Save["/api/malleabo"]
    Rule["Access rule"]
    Data["Your data endpoints"]
  end
  Hook -->|request| Ask
  Ask -->|multiple-choice questions| Model["Decision model"]
  Hook -->|edits| Save
  Save --> Store[("Your database")]
  Rule --> Ask
  Rule --> Save
  Rule --> Data
  Surface -->|your components fetch as before| Data
```

1. The **catalog** lists the widgets users may have and what they may change.
2. When a user types, your server turns the catalog into multiple-choice questions, and the model picks answers. Code turns those into **ops**, such as "insert this widget".
3. The browser makes the change and saves it as a **delta**: a small JSON list of ops.
4. On each visit, the user's deltas are replayed over your current screen. Your own updates still reach everyone.

Your components, API and data stay as they are.

## What you'll add

```
src/
  widgets.tsx      your components, unchanged
  catalog.tsx      1. what users may have and change
  Dashboard.tsx    2. draws the screen, with a box to type in
server/
  app.ts           3. two routes, and 5. a check on your data endpoints
  access.ts        4. who may have what
```

Steps 1 and 2 are enough to try it. The rest is for real users.

## 1. Describe your widgets

Wrap each component once. The component itself doesn't change.

```tsx
// What users may put on their screen, and what they may change about it. The browser and the server both use this.
import { catalogFrom, malleable } from "@malleabo/react";
import { Invoices, Salaries, Stat } from "./widgets";

export const { catalog, components } = catalogFrom(
  {
    version: 1,
    // Today's screen. Everyone starts here.
    base: [
      { id: "revenue", type: "Stat", size: "s", props: { metric: "revenue" } },
      { id: "shipments", type: "Stat", size: "s", props: { metric: "shipments" } },
      { id: "invoices", type: "Invoices", size: "m" },
      { id: "salaries", type: "Salaries", size: "m" },
    ],
    // Choices for the whole page. The first is the default.
    settings: { theme: { about: "color theme", values: ["light", "dark"] } },
  },
  {
    Stat: malleable(Stat, {
      name: "Number",
      about: "One headline number",
      sizes: ["s", "m"],
      props: { metric: ["revenue", "shipments", "returns"] }, // users may change this
      meanings: { metric: { revenue: "Money coming in", shipments: "Orders sent out", returns: "Orders sent back" } },
      fixed: ["currency"], // only the app sets this
    }),
    Invoices: malleable(Invoices, {
      about: "Bills sent to customers, and who still owes money",
      sizes: ["m", "l"],
      props: { status: ["all", "paid", "overdue"] },
    }),
    Salaries: malleable(Salaries, { about: "What each employee is paid", sizes: ["m"] }),
  },
);
```

- **Start with about ten widgets** that only show things. Leave out buttons that pay, delete or send.
- **`base` is your current screen**, so nobody notices a change on day one.
- **Check optional props.** A prop in `props` gets the first value of its list unless `base` or `defaults` says otherwise. If your component shows "everything" without it, write `defaults: { room: undefined }`. If users should be able to go back to everything, give that a value of its own, such as `"all"`.
- **`about` and `meanings` are what the AI goes by.** Say what someone would look here for. [How to describe widgets](asking.md#describe-widgets-well).
- **Your server imports this file too**, and it contains React components. Next.js, Remix and similar handle that. With plain Node, run your server with [`tsx`](https://tsx.is), as the example does, or bundle it.

## 2. Draw the screen

```tsx
import { httpAsk } from "@malleabo/ai";
import { httpAccess, httpStore } from "@malleabo/core/http";
import { AskBar, Surface, useMalleabo } from "@malleabo/react";
import { catalog, components } from "./catalog";

// Create these once, outside the component.
const store = httpStore("/api/malleabo");
const access = httpAccess("/api/malleabo");
const ask = httpAsk("/api/ask");

export function Dashboard({ user }: { user: string }) {
  const ui = useMalleabo({ catalog, store, access, ask, app: "acme", user });
  return (
    <main data-theme={ui.tree.settings?.theme}>
      <h1>Acme</h1>
      {ui.error && <p role="alert">Your screen couldn't be loaded. <button onClick={() => void ui.reload()}>Try again</button></p>}
      <AskBar ui={ui} className="ask" />
      <Surface tree={ui.tree} components={components} app={{ currency: "€" }} />
    </main>
  );
}
```

`Surface` replaces the markup that placed your widgets. It draws a 12-column grid, and adapts to phones. `AskBar` is a plain box with suggestions and undo. It has no styles, so give it a `className`, or [write your own](reference.md#write-your-own-ask-box).

**Move your layout over.** `Surface` now places the widgets, so:

- Remove the flex or grid container you had, and outer margins and minimum widths on the cards.
- Give cards `height: 100%` if those in a row should line up.
- For page settings, put `data-theme={ui.tree.settings?.theme}` on an element around everything that should change, and style it in CSS.
- For phones, your page needs `<meta name="viewport" content="width=device-width,initial-scale=1">`.

**To try it without a server**, use `browserStore()` from `@malleabo/core` as the store, and leave out `access` and `ask`.

## 3. Add two routes

One saves edits, the other answers requests. The handlers take web `Request`s. `toNode` runs them in Express, Fastify, Koa or plain Node, before or after `express.json()`.

```ts
import { matchWords } from "@malleabo/ai";
import { clefApi, createAskHandler } from "@malleabo/ai/server";
import { createHandler } from "@malleabo/core/http";
import { nodeRequest, toNode } from "@malleabo/core/node";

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
```

In Next.js and other frameworks with web `Request`s, export the handlers directly:

```ts
// app/api/malleabo/route.ts
const handle = createHandler({ ...shared, app: "shop", store });
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };

// app/api/ask/route.ts
const handle = createAskHandler({ ...shared, decide });
export { handle as POST };
```

- **The model's token is a secret.** It stays in this file and never reaches the browser. [Keep your key safe](asking.md#keep-your-key-safe).
- **`user` must come from your session.** Return `null` when signed out, and the route answers 401. `nodeRequest(request)` gives you the Express request, for `req.session` or `req.user`.
- **Limit requests**, because each one costs a little: `allow: (user) => underLimit(user)` in `createAskHandler`. A long request such as "hide this and show that" makes several.
- **For the store**, use `postgresStore(pool)` from `@malleabo/postgres` (run its `schema` once), or write [the four methods](reference.md#stores) for your own database. A backend in another language can follow [the save API](save-api.md).

## 4. Say who may have what

Skip this if every user may see everything.

```ts
// Who may have what. This stays on the server.
import { defineAccess } from "@malleabo/core";
import { catalog } from "../src/catalog";

export interface User {
  id: string;
  role: "finance" | "warehouse";
}

export const access = defineAccess<User>(catalog, (user) => ({
  Stat: { metric: user.role === "finance" ? true : ["shipments", "returns"] },
  Invoices: user.role === "finance",
  Salaries: user.role === "finance",
}));
```

A widget you leave out isn't allowed. [More about access](access.md).

## 5. Guard your data

**This is the part that keeps data safe.** The rule above shapes the screen, but anyone can call your API directly. Check the same rule there:

```ts
const guard = (widget: string, props: (req: Request) => Record<string, unknown> = () => ({})): RequestHandler => (req, res, next) => {
  const user = session(req);
  if (!user) res.status(401).json({ error: "Sign in first." });
  else if (!access.allows(user, widget, props(req))) res.status(403).json({ error: "You can't see this." });
  else next();
};

app.get("/api/salaries", guard("Salaries"), (_req, res) => void res.json([{ name: "Ana", pay: 5000 }, { name: "Bo", pay: 4200 }]));
app.get("/api/stat", guard("Stat", (req) => ({ metric: req.query.metric })), (req, res) => void res.json({ value: STATS[String(req.query.metric)] }));
```

## More than one page?

Prepare pages, lock some, and give users a sidebar if you like: [Pages and a sidebar](pages.md).

## 6. Before you go live

- [ ] Every data endpoint calls `access.allows`, or has its own check.
- [ ] `user` comes from the session in both routes.
- [ ] The model's token is only on the server, and may only use Workers AI.
- [ ] Requests are limited per user.
- [ ] You tried 20 to 30 requests in your users' own words, and fixed the descriptions that were misunderstood.
- [ ] CI runs [`checkRelease`](reference.md#check-a-release), so an update can't break saved screens.
- [ ] `enabled` is on a feature flag. Turning it off shows your base screen and keeps saved edits.
- [ ] Your privacy policy covers that typed requests go to the model's company.

Then release it to your own team, to 5% of users, and to everyone.
