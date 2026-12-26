# Malleabo

An open source kit for apps that each user can reshape by asking. You ship a catalog of widgets. Each user's changes are stored as small JSON deltas and replayed over your app, so their edits survive your releases.

Early release: the API can change. The npm packages aren't published yet; run the [example app](examples/acme) from this repository.

| Package | What it does |
| --- | --- |
| `@malleabo/core` | Catalog, delta format, resolver, migrations, release check, access rules, browser storage, and an API client and handler (`/http`). No dependencies. |
| `@malleabo/react` | `malleable()` wrapper, `useMalleabo` hook and `<Surface>` renderer. |
| `@malleabo/ai` | Turns what a user types into changes, with a decision model such as Clef, Jev or Gemini Decision. |
| `@malleabo/small` | A 13 MB model that answers many requests in the browser. Optional. |
| `@malleabo/postgres` | Delta storage in your own Postgres. |

The [website](https://github.com/malleabo/website) has the landing page and [live demo](https://www.malleabo.com/). The [model repository](https://github.com/malleabo/model) has training code and evaluation data.

## Start here

| | |
| --- | --- |
| [Add it to your app](docs/guide.md) | One screen, step by step, with a diagram and a checklist |
| [Example app](examples/acme) | Express, React and Vite. `npm install && npm run example` |
| [Pages and a sidebar](docs/pages.md) | Prepared pages, locked or malleable, and a sidebar that can be a widget |
| [Reference](docs/reference.md) | Every option, op and store |
| [Asking](docs/asking.md) | How requests are understood, models, and describing widgets |
| [Access](docs/access.md) | Who may have what |
| [Save API](docs/save-api.md) | For backends in other languages |

## What it looks like

```tsx
// catalog.tsx: your components stay as they are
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
const store = httpStore("/api/malleabo"), ask = httpAsk("/api/ask");

function Dashboard({ user, storeId }) {
  const ui = useMalleabo({ catalog, store, ask, app: "shop", user });
  return (
    <>
      <AskBar ui={ui} />
      <Surface tree={ui.tree} components={components} app={{ storeId }} />
    </>
  );
}
```

A user types "last 90 days, and make it smaller", and the screen changes. The catalog becomes multiple-choice questions, and a decision model picks the answers. It can't invent a widget, and it is never offered what the user may not have.

## Work on Malleabo

```sh
npm install
npm run build
npm run check   # types, including the example
npm test
```

## Not built yet

A `scan` command that drafts wrappers from your prop types, catalog search for large apps, org and device layers in the hook (the resolver already accepts them), an expression language for bindings, sandboxed custom widgets, and the hosted service.
