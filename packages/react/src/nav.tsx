import { createContext, useContext, useEffect, useRef } from "react";
import type { PageInfo } from "@malleabo/core";
import { dragList } from "@malleabo/core/drag";

/** Everything a sidebar, menu or tab bar needs. It is `ui.nav`, and what `useNav()` returns. */
export interface Nav {
  /** The page that is open, or undefined if the app has no pages. */
  page: PageInfo | undefined;
  /** Every page this user may have, with or without a pill. */
  pages: PageInfo[];
  /** The pages with a pill, in the user's order. */
  pills: PageInfo[];
  /** Opens a page. If its pill can be added and isn't there, it is added. */
  open(page: string): void;
  /** Adds a pill, or moves it. `after` is another page, or "start". */
  pin(page: string, after?: string): Promise<void>;
  unpin(page: string): Promise<void>;
}

export const NavContext = createContext<Nav | null>(null);

/** For your own sidebar widget. Works in any component inside a `<Surface nav={ui.nav}>`. */
export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error("useNav needs <Surface nav={ui.nav}> around it");
  return nav;
}

export interface SidebarProps {
  /** `ui.nav`. Not needed inside a Surface. */
  nav?: Nav;
  className?: string;
  /** Makes the pills links, for apps with a URL per page. */
  href?: (page: string) => string;
}

/**
 * A plain list of pills, with a way to add, remove and drag them. Use it as a widget, put it in your own layout, or
 * write your own with `useNav`. It has no styles: use `className` and the `data-` attributes.
 */
export function Sidebar({ nav: given, className, href }: SidebarProps) {
  const around = useContext(NavContext), nav = given ?? around;
  if (!nav) throw new Error("Sidebar needs nav={ui.nav}, or a <Surface nav={ui.nav}> around it");
  const box = useRef<HTMLElement>(null), latest = useRef(nav);
  latest.current = nav;
  useEffect(() => dragList(box.current!, (page, after) => latest.current.pin(page, after)), []);
  const more = nav.pages.filter((p) => !p.pinned && p.movable);
  return (
    <nav ref={box} className={className} aria-label="Pages" data-sidebar="">
      <ul>
        {nav.pills.map((p) => {
          const same = { "data-pill": p.id, "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown", "data-locked": p.malleable ? undefined : "", "aria-current": p.id === nav.page?.id ? ("page" as const) : undefined, children: p.name };
          return (
            <li key={p.id} data-drag={p.id}>
              {href ? <a href={href(p.id)} {...same} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); nav.open(p.id); }} /> : <button type="button" {...same} onClick={() => nav.open(p.id)} />}
              {p.movable && <button type="button" data-unpin="" aria-label={`Take ${p.name} out of the sidebar`} onClick={() => void nav.unpin(p.id)}>×</button>}
            </li>
          );
        })}
      </ul>
      {more.length > 0 && (
        <details data-add-page="">
          <summary>Add a page</summary>
          {more.map((p) => <button key={p.id} type="button" onClick={() => void nav.pin(p.id)}>{p.name}</button>)}
        </details>
      )}
    </nav>
  );
}
