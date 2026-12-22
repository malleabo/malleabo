# Reference

## Where things come from

| Import from | What |
| --- | --- |
| `@malleabo/react` | `catalogFrom`, `malleable`, `useMalleabo`, `Surface`, `AskBar`, `Sidebar`, `useNav`, `says` |
| `@malleabo/core` | `defineCatalog`, `defineAccess`, `restrict`, `openPage`, `listPages`, `resolve`, `propose`, `checkRelease`, `browserStore`, `memoryStore` |
| `@malleabo/core/http` | Browser: `httpStore`, `httpAccess`. Server: `createHandler` |
| `@malleabo/core/drag` | `dragList`, for a [sidebar of your own](pages.md#the-sidebar-is-up-to-you) |
| `@malleabo/core/node` | `toNode`, `nodeRequest` |
| `@malleabo/ai` | `httpAsk`, `matchWords`, `interpret` |
| `@malleabo/ai/server` | Only on a server: `createAskHandler`, `clef`, `clefApi`, `jev`, `gemini`, `readAnswers` |
| `@malleabo/postgres` | `postgresStore`, `schema`, `allUsers` |

## Catalog

`catalogFrom(options, widgets)` returns `{ catalog, components }`.

| Option | What it does |
| --- | --- |
| `version` | Raise it when you rename or remove something |
| `base` | The starting screen: `{ id, type, size?, props? }` in order |
| `pages` | Pages you prepared, instead of `base`. See [Pages and a sidebar](pages.md). |
| `frame` | Side widgets that are there from the start, such as a sidebar |
| `settings` | Choices for the whole app: `{ theme: { about, values } }`. The first value is the default. |
| `migrations` | Renames, so old edits still fit. See [Check a release](#check-a-release). |
| `maxWidgets` | Most widgets on one screen. Defaults to 40. |

`malleable(Component, options)` describes one widget:

| Option | What it does |
| --- | --- |
| `about` | What it shows. The AI goes by this. |
| `name` | What people call it. Users see it in replies. Made from the key if left out. |
| `sizes` | Any of `"s"`, `"m"`, `"l"`. A new widget gets the first. |
| `sides` | Makes it a side widget, which stays beside every page: any of `"left"`, `"right"`, `"top"`, `"bottom"` |
| `props` | What users may change: a list of values, `{ min, max }` for whole numbers, or `{ maxLength }` for text |
| `defaults` | Values for widgets that don't say, in `base` too. Otherwise the first of each list, or the lowest number. `{ room: undefined }` leaves an optional prop out. |
| `meanings` | What values mean: `{ metric: { aov: "Average order value" } }` |
| `fixed` | Props only your app sets, through `<Surface app={...}>` |

Your own `props` may have any name, including `size` and `title`.

To write a catalog without React, use `defineCatalog({ version, widgets, base })`. There, `base` is a whole screen: `{ density: "comfortable", nodes: [{ id, type, size, props }] }`.

## useMalleabo

| Option | What it is |
| --- | --- |
| `catalog` | From `catalogFrom` |
| `store` | Where edits are kept. Create it once, outside the component. |
| `app`, `user` | Names for this app and this user, as text. Browser stores use them as a key. Your server ignores them and uses the session. |
| `ask` | `httpAsk(url)`. Leave it out if users don't type requests. |
| `access` | `httpAccess(url)`, or the manifest itself. Leave it out if everyone may have everything. |
| `page`, `onPage(page)` | For your router. See [Pages](pages.md#with-your-router). |
| `enabled` | `false` shows the base screen and saves nothing |
| `pause` | Milliseconds of quiet before a preview. Defaults to 250. |

It returns:

| Field | What it is |
| --- | --- |
| `tree` | The screen to draw, including a preview. Page settings are in `tree.settings`. |
| `ready` | True once edits and access have loaded |
| `error`, `reload()` | Why loading failed, or `null`, and a way to try again |
| `ask(text)` | Works out a request and saves it if it is clear. Returns an [outcome](asking.md#outcomes). Rejects if the server can't be reached or refuses. |
| `preview(text)` | Optional: shows what a request would do. Call it on every keystroke, and with `""` to stop. It asks the model at each pause. |
| `previewing` | The outcome on show, or `null` |
| `choose(option, text)` | Does one of the suggestions |
| `commit(ops, why)` | Makes a change from your own buttons or drag and drop. Rejects if it isn't allowed. |
| `undo()` | Removes the newest change, and opens the page it was on |
| `nav` | The pages and their pills. See [Pages](pages.md). |
| `deltas`, `setOff(id, off)` | The user's changes, and a way to switch one off |
| `conflicts` | Changes that no longer fit. Show these to the user. |
| `catalog` | The catalog as this user may use it |

## Surface

| Prop | What it does |
| --- | --- |
| `tree`, `components` | From `useMalleabo` and `catalogFrom` |
| `app` | Values for `fixed` props |
| `className` | For the grid element |
| `gap` | Pixels between widgets. Defaults to 16, and halves on a compact screen. |
| `nav` | `ui.nav`, for a sidebar widget |
| `children` | Your own content, in place of the grid |
| `narrow` | Below this width, small widgets take half a row and the rest a full one. Defaults to 640. |

Sizes `s`, `m` and `l` take 3, 6 and 12 of 12 columns. Every widget sits in a `<section>` with `data-widget` and `data-size`. The grid has `data-density`, and a `data-` attribute for each page setting, such as `data-theme`. If one widget crashes, the rest keep working.

## AskBar

| Prop | What it does |
| --- | --- |
| `ui` | What `useMalleabo` returned |
| `placeholder`, `className` | As usual |
| `live` | Shows changes while the user types. Costs about three times as many model requests. Defaults to `false`. |

It has no styles. To style it, use:

| Selector | What it is |
| --- | --- |
| `[data-ask-bar] form` | The box, with an `input` and two buttons |
| `[data-ask-reply]` | The reply. It is there even when empty, so give it a `min-height`. |
| `[data-ask-options]` | The suggestions, as buttons |

## Write your own ask box

`AskBar` uses only what `useMalleabo` returns, so you can replace it:

```tsx
import { says, type MalleaboUI } from "@malleabo/react";

function MyAskBox({ ui }: { ui: MalleaboUI }) {
  const [text, setText] = useState("");
  const [reply, setReply] = useState("");
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      try {
        const outcome = await ui.ask(text);
        setReply(says(outcome)); // if outcome.kind is "ask", show outcome.options as buttons
        setText("");
      } catch (error) {
        setReply((error as Error).message);
      }
    }}>
      <input value={text} onChange={(e) => setText(e.target.value)} />
      <p role="status">{reply}</p>
    </form>
  );
}
```

## Ops

A delta is `{ id, base, why, ops }`, and `page` if the app has pages. `base` is the catalog version it was made for, and `why` is what the user asked.

| Op | What it does |
| --- | --- |
| `{ op: "insert", id, type, props?, size?, after? }` | Adds a widget |
| `{ op: "set", id, prop, value }` | Changes one prop. Every widget also takes a `title` of up to 60 characters. Your component gets it as its `title` prop, and decides whether to show it. |
| `{ op: "resize", id, size }` | Changes its size |
| `{ op: "move", id, after? }` | Moves it |
| `{ op: "remove", id }` | Takes it off the screen |
| `{ op: "setting", name, value }` | Changes a setting for the whole app |
| `{ op: "dock", id, side }` | Moves a side widget to another side |
| `{ op: "pin", page, after? }`, `{ op: "unpin", page }` | Adds or removes the pill of a page |
| `{ op: "density", value }` | `"comfortable"` or `"compact"` |

`after` is the id of a widget, or `"start"` for the top. Without it, the widget goes to the end. New ids are yours to pick: short, lowercase, with dashes. `commit` applies all of its ops or none.

## Stores

| Store | Edits are kept |
| --- | --- |
| `browserStore()` | In this browser |
| `httpStore(url)` | On your server |
| `postgresStore(pool)` | In Postgres. Use it on the server, inside `createHandler`. |
| `memoryStore()` | Until the process ends. For tests. |

For another database, write a `DeltaStore`:

```ts
interface DeltaStore {
  list(key: { app: string; user: string }): Promise<Delta[]>; // oldest first
  append(key, delta: Delta, seen: string | null): Promise<void>;
  setOff(key, id: string, off: boolean): Promise<void>;
  undo(key): Promise<void>; // removes the newest
}
```

`seen` is the id of the newest delta the browser had, or `null`. If that is no longer the newest, throw `StaleError` from `@malleabo/core`. Check and save in one step, so two devices can't both succeed.

## Handlers

`createHandler({ catalog, store, app, user, access? })` serves GET, POST, PATCH and DELETE. [All requests and statuses](save-api.md).

`createAskHandler({ catalog, decide, user, access?, allow?, about?, place?, limits? })` serves POST:

| Option | What it does |
| --- | --- |
| `decide` | [The model](asking.md#choose-a-model) |
| `allow(user, request)` | Return `false` to answer 429, for example past a daily limit |
| `about` | Your app in a few words, such as "Dashboard of an online shop" |
| `place` | `"start"` puts new widgets at the top. Defaults to `"end"`. |
| `limits` | [How sure to be](asking.md#how-sure-is-sure) |

In both, `user(request)` returns the user's id as text, or `null`. `access(request)` returns `access.manifest(yourUser)`, and only runs once `user` has returned an id.

## Check a release

Run this in CI. It replays everyone's edits on the new catalog and lists those that would stop working:

```ts
import { checkRelease } from "@malleabo/core";
import { allUsers } from "@malleabo/postgres";

const report = checkRelease(liveCatalog, nextCatalog, await allUsers(pool, "shop"));
if (report.broken.length) {
  console.error(report.broken); // [{ user, conflicts }]
  process.exit(1);
}
```

If you rename something, say so once and old edits still fit:

```ts
migrations: [{
  to: 2,
  renameWidget: { TopProducts: "ProductRanking" },
  renameProp: { TopProducts: { by: "rankBy" } },
}]
```
