# Who may have what

Different users may have different widgets, or different values of one widget. You write that as one rule on your server. Malleabo uses it for the screen, saved edits, the AI and your data endpoints.

## Write the rule

```ts
// access.ts, on the server
import { defineAccess } from "@malleabo/core";

interface User { id: string; role: string } // your own user object, whatever it looks like

export const access = defineAccess<User>(catalog, (user) => ({
  Orders: true,
  Payroll: user.role === "finance",
  Kpi: { metric: user.role === "packer" ? ["orders", "refunds"] : true },
  TrendChart: { metric: user.role === "packer" ? ["orders", "refunds"] : true },
}));
```

- `true` allows the whole widget, `false` none of it.
- An object limits some props: a list of values, or `{ min, max }` for a number range. Props you don't mention aren't limited. Free-text props can't be limited.
- **A widget you leave out is not allowed**, so a new widget stays hidden until you add it here.
- If your app has [pages](pages.md#access), list those too: `"page:orders": true`.
- A name or value that isn't in the catalog throws, because a misspelled limit would limit nothing.

`user` here is your own user object. That differs from `user` in the handlers, which returns only an id.

## Guard your data. This is the real lock.

```ts
// app/api/kpi/route.ts
if (!access.allows(user, "Kpi", { metric, days: Number(days) })) return new Response(null, { status: 403 });
```

Anyone can change what runs in their own browser, so everything else on this page is for a good experience, not for security.

- Pass every prop the request uses. A limited prop you don't pass is refused.
- Pass values as the catalog has them: `30`, not `"30"`.
- It answers `false` both for "not allowed" and "no such value".
- `allows` knows about widgets and values, not rows. "Only their own orders" stays in your query.
- **Limit every widget that shows the same data.** If `Kpi` hides revenue but `TrendChart` doesn't, revenue is not hidden. Malleabo can't tell that two widgets share data.

## Send it to the browser

Add `access` to the route you already have:

```ts
const handle = createHandler({
  catalog, store, app: "shop",
  user: async (request) => (await getSession(request))?.userId ?? null, // null: answers 401, and `access` isn't called
  access: async (request) => access.manifest(await getUser(request)),
});
```

The route then refuses edits the user isn't allowed to make, and answers `GET ?access=1` with this user's manifest. In the browser:

```tsx
import { httpAccess, httpStore } from "@malleabo/core/http";

const store = httpStore("/api/malleabo");
const access = httpAccess("/api/malleabo"); // create both once, outside the component

const ui = useMalleabo({ catalog, store, access, app: "shop", user });
```

You can also pass the manifest itself, for example from server-rendered props: `useMalleabo({ ..., access: session?.access })`. Nothing is shown while it is missing or if it can't be loaded.

Call `ui.reload()` after someone's role changes. Until then their screen is out of date, but your server already refuses.

## What the user sees

- The starting screen without the widgets they may not have.
- Their saved edits. If they lose access to a widget, it leaves the screen and is reported in `ui.conflicts`. The edit is kept, and the widget returns if access does.

## Asking

Pass the same rule to `createAskHandler`. The model is only ever offered what this user may have, so it can't suggest anything else, and hidden widgets and values are never sent to it. The one exception is what you write yourself: a widget's `about` is sent to everyone who may have that widget, so [describe values in `meanings`](asking.md#describe-widgets-well).

**Names can leak.** Your JavaScript contains every widget's name and description. If a name is itself secret, leave that widget out of the build that role receives.

## The manifest

Plain JSON, so any backend can produce it:

```json
{
  "Orders": true,
  "Kpi": { "metric": ["orders", "refunds"] },
  "History": { "limit": { "min": 1, "max": 20 } }
}
```

List only what is allowed. A widget with a limit the browser doesn't understand is left out.
