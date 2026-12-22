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
