# @malleabo/core

Framework-independent catalogs, layout changes, and storage for [Malleabo](https://github.com/malleabo/malleabo).

```sh
npm install @malleabo/core
```

```ts
import { defineCatalog, resolve } from "@malleabo/core";

const catalog = defineCatalog({
  version: 1,
  widgets: { Sales: { about: "Daily sales", sizes: ["m", "l"], props: {}, defaults: {} } },
  base: { density: "comfortable", nodes: [{ id: "sales", type: "Sales", size: "m", props: {} }] },
});

const { tree, conflicts } = resolve(catalog, [{
  id: "first-edit",
  base: 1,
  why: "Make sales wider",
  ops: [{ op: "resize", id: "sales", size: "l" }],
}]);
```

Save deltas, not copies of the whole screen. Replaying them over the current catalog keeps user edits separate from app updates. `checkRelease` finds saved edits that would break on a new catalog.

- `@malleabo/core/http`: `httpStore`, `httpAccess`, and the server-side `createHandler`.
- `@malleabo/core/node`: adapt Web `Request` handlers to Node HTTP servers.
- `@malleabo/core/drag`: pointer and keyboard reordering for lists.

See the [core reference](https://github.com/malleabo/malleabo/blob/main/docs/reference.md) and [access rules](https://github.com/malleabo/malleabo/blob/main/docs/access.md). Catalog restrictions do not replace authorization on your data endpoints.
