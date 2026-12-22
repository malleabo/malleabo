# Malleabo

An open source kit for apps that each user can reshape by asking. You ship a catalog of widgets. Each user's changes are stored as small JSON deltas and replayed over your app, so their edits survive your releases.

Early scaffold: the API will change, and nothing is on npm yet.

| Package | What it does |
| --- | --- |
| `@malleabo/core` | Catalog, delta format, resolver, migrations, release check, and an API handler (`/http`). No dependencies. |
| `@malleabo/react` | `malleable()` wrapper, `useMalleabo` hook and `<Surface>` renderer. |
| `@malleabo/ai` | The `patch_ui` tool, a system prompt, and a local-first model router. |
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
import { httpStore } from "@malleabo/core/http";
import { Surface, useMalleabo } from "@malleabo/react";

const store = httpStore("/api/malleabo");

function Dashboard({ user, storeId }) {
  const ui = useMalleabo({ catalog, store, app: "shop", user });
  return <Surface tree={ui.tree} components={components} app={{ storeId }} />;
}
```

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

If saved edits can't be loaded, `ui.error` is set and the base screen stays up. Call `ui.reload()` to try again.

The handler checks every delta against the catalog and takes the user from your session. Your own data endpoints still need their own permission checks.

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
