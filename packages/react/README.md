# @malleabo/react

Let users reshape a React screen by asking. Keep your existing components; describe which ones can be placed and what users can change.

```sh
npm install @malleabo/react @malleabo/core
```

```tsx
import { browserStore } from "@malleabo/core";
import { AskBar, catalogFrom, malleable, Surface, useMalleabo } from "@malleabo/react";

function Sales() {
  return <article>Daily sales</article>;
}

const { catalog, components } = catalogFrom(
  { version: 1, base: [{ id: "sales", type: "Sales", size: "m" }] },
  { Sales: malleable(Sales, { about: "Daily sales", sizes: ["m", "l"] }) },
);
const store = browserStore();

export function Dashboard({ user }: { user: string }) {
  const ui = useMalleabo({ catalog, store, app: "shop", user });
  return (
    <>
      <AskBar ui={ui} />
      <Surface tree={ui.tree} components={components} nav={ui.nav} />
    </>
  );
}
```

This browser-only example uses word matching, needs no key, and keeps edits on this device. Try “make sales bigger”. To add a hosted model or sync saved edits across devices, follow the [integration guide](https://github.com/malleabo/malleabo/blob/main/docs/guide.md). See [pages and sidebars](https://github.com/malleabo/malleabo/blob/main/docs/pages.md) for navigation.
