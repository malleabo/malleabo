# Pages and a sidebar

Prepare a few pages, and let users move between them. You decide which ones they may change. Everything here is optional: an app without `pages` has one screen.

```tsx
export const { catalog, components } = catalogFrom(
  {
    version: 1,
    pages: {
      overview: { base: [{ id: "sales", type: "Sales" }, { id: "map", type: "Map" }] },
      orders: { about: "Packing and sending orders, refunds", base: [{ id: "orders", type: "Orders" }] },
      marketing: { about: "Visitors and where they come from", pill: "optional", base: [/* ... */] },
      "month-end": { malleable: false, base: [/* ... */] },
      settings: { malleable: false, pill: "always" }, // drawn by your app
    },
    frame: [{ id: "sidebar", type: "Sidebar" }],
  },
  {
    // ...your widgets
    Sidebar: malleable(Sidebar, { about: "The menu with the app's pages", sizes: ["s"], sides: ["left", "right", "top"] }),
  },
);
```

Use `pages` instead of `base`. The first page opens first.

| Setting | What it does |
| --- | --- |
| `name` | What people call it. Made from the key if left out: `month-end` becomes "Month end". |
| `about` | What someone would go there for. The AI goes by this. |
| `base` | The starting screen. Leave it out for a blank page, or for one your app draws itself. |
| `malleable` | `false` locks the page. Defaults to `true`. |
| `pill` | Its place in the sidebar. See below. |

| `pill` | At first | Users can |
| --- | --- | --- |
| `true` (the default) | There | Remove it, and add it back |
| `"optional"` | Not there | Add it. Opening the page adds it too. |
| `"always"` | There | Not remove it |
| `false` | Never there | Only open the page by asking, or from your own links |

## What belongs to a page

| Change | Where it applies |
| --- | --- |
| Adding, moving, resizing, changing or removing a widget | The page it was made on |
| Page settings such as a theme, pills, and the sidebar | Everywhere, also on locked pages |

If you lock a page later, edits users made to it are kept but not shown, and are reported in `ui.conflicts`. They return if you unlock it.

## Asking

These work without more setup:

- "open orders", "back to the overview", "go to oders": a page's name needs no model, even with a typo
- "where do i go to pack and send stuff", "bring up the page for my accountant": found by the page's `about`, so say there what people do on it
- "add marketing to my sidebar", "add orders and stock", "add all the pages", "hide the orders pill" (or tab, button, link, chip: these need no model)
- "keep this page in my menu", "take this one off the list on the left"
- "put stock first in my sidebar", "move orders below stock", "swap orders and stock", "sort the menu by name"
- "put the sidebar on the right", "hide the sidebar"

A request to change a locked page returns `{ kind: "cant", reason: "locked" }`. Opening a page returns `do` with `go: "orders"`, and `ui.ask` opens it for you.

## The sidebar is up to you

**No sidebar.** Pages open by asking, or when you call `ui.nav.open("orders")`.

**One that always stays.** Put it in your own layout. `Sidebar` is a plain list of pills, with buttons to add and remove them:

```tsx
<Sidebar nav={ui.nav} />
<Surface tree={ui.tree} components={components} />
```

**One that users can move and hide.** Make it a widget with `sides`, list it in `frame`, and pass `nav` to `Surface`:

```tsx
<Surface tree={ui.tree} components={components} nav={ui.nav} />
```

A widget with `sides` stays beside every page instead of on one. The first side is the usual one. `frame` lists those that are there from the start. This works for any widget, such as a clock or a help panel.

You can write the sidebar yourself. `useNav()` works in any component inside `Surface`:

```tsx
function Menu({ look }: { look: "words" | "icons" }) {
  const { page, pills, open } = useNav();
  return pills.map((p) => (
    <button key={p.id} aria-current={p.id === page?.id ? "page" : undefined} onClick={() => open(p.id)}>
      {look === "icons" ? icons[p.id] : p.name}
    </button>
  ));
}
```

Give it `props: { look: ["words", "icons"] }`, and users can change how it looks, like any other widget.

**Dragging.** Users can drag the pills of `Sidebar` into another order with a mouse, by pressing and holding on a touch screen, or with Alt and the arrow keys. To get the same in your own sidebar, give each item `data-drag` and call `dragList`:

```tsx
import { dragList } from "@malleabo/core/drag";

const nav = useNav(), list = useRef<HTMLUListElement>(null), latest = useRef(nav);
latest.current = nav;
useEffect(() => dragList(list.current!, (page, after) => latest.current.pin(page, after)), []);

<ul ref={list}>{nav.pills.map((p) => <li key={p.id} data-drag={p.id}>...</li>)}</ul>
```

| `ui.nav` and `useNav()` | What it is |
| --- | --- |
| `page` | The open page |
| `pages` | Every page this user may have |
| `pills` | Those with a pill, in the user's order |
| `open(page)` | Opens a page, and adds its pill if it can have one |
| `pin(page, after?)` | Adds a pill, or moves it after another one. `"start"` puts it first. |
| `unpin(page)` | Removes a pill |

Each page is `{ id, name, about, malleable, pinned, movable }`. `movable` says whether the user may add or remove its pill.

`Sidebar` has no styles. Use `[data-pill]`, `[aria-current=page]`, `[data-locked]`, `[data-unpin]`, `[data-add-page]`, and `[data-dragging]` on the pill that is being dragged.

## Pages your app draws

Give `Surface` your own content, and it takes the place of the grid:

```tsx
<Surface tree={ui.tree} components={components} nav={ui.nav}>
  {ui.nav.page?.id === "settings" && <Settings />}
</Surface>
```

## With your router

Pass the page from the URL, and change the URL when the user opens one:

```tsx
const ui = useMalleabo({ catalog, store, app: "shop", user, page: params.page, onPage: (page) => navigate(`/${page}`) });

<Sidebar nav={ui.nav} href={(page) => `/${page}`} />
```

A page that doesn't exist, or that this user may not have, falls back to their first one.

## Access

If you use [access rules](access.md), list the pages too. One that you leave out isn't allowed, like a widget:

```ts
defineAccess<User>(catalog, (user) => ({
  Sales: true,
  Sidebar: true,
  "page:overview": true,
  "page:month-end": user.role === "finance",
}));
```

The page's name and content are then never sent to the model for other users. For a page that your app draws, check `access.allows(user, "page:month-end")` in its endpoints.

## Adding pages later

Edits users made before your app had pages belong to the first page. If you rename a page, say so, and edits follow:

```ts
migrations: [{ to: 2, renamePage: { orders: "shipping" } }]
```

[`checkRelease`](reference.md#check-a-release) checks every page.
