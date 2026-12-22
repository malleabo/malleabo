# Malleabo

An open source kit for apps that each user can reshape by asking. You ship a catalog of widgets. Each user's changes are stored as small JSON deltas and replayed over your app, so their edits survive your releases.

Early scaffold: the API will change, and nothing is on npm yet.

| Package | What it does |
| --- | --- |
| `@malleabo/core` | Catalog, delta format, resolver, migrations, release check, access rules, browser storage, and an API client and handler (`/http`). No dependencies. |
| `@malleabo/react` | `malleable()` wrapper, `useMalleabo` hook and `<Surface>` renderer. |
| `@malleabo/ai` | Turns what a user types into changes, with a decision model such as Clef, Jev or Gemini Decision. |
| `@malleabo/postgres` | Delta storage in your own Postgres. |

The landing page, docs and live demo are in the separate `website` repo.

## Run it

```sh
npm install
npm test
npm run build
```

## Use it

```tsx
// widgets.ts: your components stay as they are
import { catalogFrom, malleable } from "@malleabo/react";

export const { catalog, components } = catalogFrom(
  { version: 1, base: [{ id: "revenue", type: "RevenueChart", size: "l" }] },
  {
    RevenueChart: malleable(RevenueChart, {
      about: "Revenue per day",
      sizes: ["m", "l"],
      props: { days: [7, 30, 90] }, // users can change these
      fixed: ["storeId"],           // only your app sets these
    }),
  },
);

// Dashboard.tsx
import { browserStore } from "@malleabo/core";
import { Surface, useMalleabo } from "@malleabo/react";

const store = browserStore(); // create it once, outside the component

function Dashboard({ user, storeId }) {
  const ui = useMalleabo({ catalog, store, app: "shop", user });
  return <Surface tree={ui.tree} components={components} app={{ storeId }} />;
}
```

If saved edits can't be loaded, `ui.error` is set and the base screen stays up. Call `ui.reload()` to try again.

## Let users ask

```tsx
const ui = useMalleabo({ catalog, store, ask: httpAsk("/api/ask"), app: "shop", user });
await ui.ask("hide refunds and put low stock first");
```

The catalog becomes multiple-choice questions, and a decision model picks the answers. It can't invent a widget, and it is never offered what the user may not have. No training needed. [Read how to set it up](docs/asking.md).

## Choose where edits are saved

The `store` setting decides. Nothing else in your app changes.

| Store | Edits are kept | Needs a server |
| --- | --- | --- |
| `browserStore()` | In this browser. Lost if the user clears it, and not on their other devices. | No |
| `httpStore("/api/malleabo")` | On your server, so they follow the user's login | Yes |

```ts
import { httpStore } from "@malleabo/core/http";

const store = httpStore("/api/malleabo");
```

Switching stores doesn't move edits that are already saved.

With a JavaScript or TypeScript backend, the route is ready made:

```ts
// app/api/malleabo/route.ts
import { createHandler } from "@malleabo/core/http";
import { postgresStore } from "@malleabo/postgres";

const handle = createHandler({
  catalog,
  store: postgresStore(pool),
  app: "shop",
  user: async (request) => (await getSession(request))?.userId ?? null,
});
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
```

The handler checks every delta against the catalog and takes the user from your session. Backends in other languages can follow [the save API](docs/save-api.md): four small JSON requests.

Your own data endpoints still need their own permission checks, whichever store you use.

## Choose who may have what

Write one rule on your server. It shapes the screen, saved edits and the AI, and guards your data endpoints:

```ts
const access = defineAccess(catalog, (user) => ({
  Orders: true,
  Payroll: user.role === "finance",
  Kpi: { metric: user.role === "packer" ? ["orders", "refunds"] : true },
}));

access.manifest(user);                             // send this to the browser
access.allows(user, "Kpi", { metric: "revenue" }); // check this before returning data
```

The browser follows the manifest for a good experience. The `allows` check is the lock. [Read how to set it up](docs/access.md).

## Check a release

```ts
const report = checkRelease(catalogV1, catalogV2, await allUsers(db, "shop"));
// { users: 4120, broken: [{ user, conflicts }] }
```

Renames are declared once and applied on replay:

```ts
migrations: [{
  to: 2,
  renameWidget: { TopProducts: "ProductRanking" },
  renameProp: { TopProducts: { by: "rankBy" } },
}]
```

## Not built yet

A `scan` command that drafts wrappers from your prop types, shared page state such as one date range, catalog search for large apps, org and device layers in the hook (the resolver already accepts them), an expression language for bindings, sandboxed custom widgets, and the hosted service.
