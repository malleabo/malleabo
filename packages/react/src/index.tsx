import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { changesPage, listPages, openPage, propose, resolve, restrict, type Catalog, type Conflict, type Delta, type DeltaStore, type Grants, type Key, type Node, type Op, type Side, type Size, type Tree } from "@malleabo/core";
import type { Ask, Outcome, Suggestion } from "@malleabo/ai";
import { NavContext, type Nav } from "./nav.js";

export { catalogFrom, malleable, type AppOptions, type Malleable, type MalleableOptions, type Placed } from "./malleable.js";
export { Sidebar, useNav, type Nav, type SidebarProps } from "./nav.js";
export { AskBar, says, type AskBarProps } from "./ask-bar.js";

/** One React component per widget name in the catalog. */
export type Components = Record<string, ComponentType<any>>;

/** Columns out of 12, on a wide surface and on a narrow one such as a phone. */
const WIDE: Record<Size, number> = { s: 3, m: 6, l: 12 }, NARROW: Record<Size, number> = { s: 6, m: 12, l: 12 };

/** Keeps one broken widget from taking down the page. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <p role="alert">This widget failed to load.</p> : this.props.children;
  }
}

export interface SurfaceProps {
  /** `ui.tree` */
  tree: Tree;
  components: Components;
  /** Values for each widget's `fixed` props. */
  app?: Record<string, unknown>;
  className?: string;
  /** Pixels between widgets. Halved when the user asks for a tighter screen. Defaults to 16. */
  gap?: number;
  /** Below this width in pixels, small widgets take half the row and the others all of it. Defaults to 640. */
  narrow?: number;
  /** `ui.nav`, so a sidebar widget knows the pages. */
  nav?: Nav;
  /** Your own content for a page that you draw yourself. It takes the place of the grid. */
  children?: ReactNode;
}

/**
 * Draws a resolved tree on a 12 column grid: small is 3 columns, medium 6 and large 12. Small widgets fill gaps. Side widgets go around
 * the grid, or above it when there is little room.
 */
export function Surface({ tree, components, app = {}, className, gap: wide = 16, narrow = 640, nav, children }: SurfaceProps) {
  const own = children !== undefined && children !== null && children !== false, framed = own || tree.nodes.some((n) => n.side), gap = tree.density === "compact" ? wide / 2 : wide;
  const box = useRef<HTMLDivElement>(null), [small, setSmall] = useState(false), span = small ? NARROW : WIDE;
  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setSmall(element.clientWidth > 0 && element.clientWidth < narrow));
    watch.observe(element);
    return () => watch.disconnect();
  }, [narrow]);
  const draw = (node: Node) => {
    const Widget = Object.hasOwn(components, node.type) ? components[node.type] : undefined;
    const names: readonly string[] = (Widget as any)?.malleable?.fixed ?? [];
    const fixed = Object.fromEntries(names.map((name) => [name, app[name]]));
    return (
      <section key={node.id} data-widget={node.type} data-size={node.size} data-side={node.side} style={node.side ? { flex: "none" } : { gridColumn: `span ${span[node.size]}` }}>
        <Guard>{Widget ? <Widget {...node.props} {...fixed} /> : <p>No component for {node.type}</p>}</Guard>
      </section>
    );
  };
  const at = (side: Side) => tree.nodes.filter((n) => n.side === side).map(draw), column = { display: "flex", flexDirection: "column", gap } as const;
  const grid = { display: "grid", gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gridAutoFlow: "dense", gap }, onPage = () => tree.nodes.filter((n) => !n.side).map(draw);
  const drawn = (
    <div ref={box} className={className} data-density={tree.density} {...Object.fromEntries(Object.entries(tree.settings ?? {}).map(([name, value]) => [`data-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, String(value)]))} style={framed ? column : grid}>
      {framed ? (
        <>
          {at("top")}
          <div style={{ display: "flex", flexDirection: small ? "column" : "row", gap }}>
            {at("left")}
            {own ? <div data-page="" style={{ flex: 1, minWidth: 0 }}>{children}</div> : <div data-page="" style={{ ...grid, flex: 1, minWidth: 0, alignContent: "start" }}>{onPage()}</div>}
            {at("right")}
          </div>
          {at("bottom")}
        </>
      ) : onPage()}
    </div>
  );
  return nav ? <NavContext.Provider value={nav}>{drawn}</NavContext.Provider> : drawn;
}

export interface MalleaboUI {
  /** True once saved edits, and access if you use it, have loaded. */
  ready: boolean;
  /** Why the last load failed, or null. */
  error: Error | null;
  /** Loads saved edits and access again. Never rejects: a failure is reported in `error`. */
  reload(): Promise<void>;
  /** The screen to draw, with the preview if there is one. Before saved edits load it is the base screen, or empty while access isn't known. */
  tree: Tree;
  /** Ops that no longer fit. Show these to the user. */
  conflicts: Conflict[];
  deltas: Delta[];
  /** The catalog as this user may use it. Give this one to prompts, tools and models. */
  catalog: Catalog;
  /**
   * Works out what the user typed and, if that is clear, does it and saves it. Show the outcome: what was
   * done, a few suggestions as buttons, or that it can't be done. Needs the `ask` option.
   */
  ask(text: string): Promise<Outcome>;
  /**
   * Shows what a request would do while the user is still typing. Call it on every keystroke: it waits for a
   * pause, and `tree` becomes the changed screen. Nothing is saved until `ask`, which reuses the answer.
   * Call it with "" to go back.
   */
  preview(text: string): void;
  /** What the preview on the screen would do, or null. */
  previewing: Outcome | null;
  /** Does one of the suggestions from `ask`. */
  choose(suggestion: Suggestion, text: string): Promise<void>;
  commit(ops: Op[], why: string): Promise<Tree>;
  /** The app's pages and their pills. Empty if the catalog has no pages. */
  nav: Nav;
  /** Removes the newest change. If it was made on another page, that page opens, so the user sees it. */
  undo(): Promise<void>;
  setOff(id: string, off: boolean): Promise<void>;
}

export interface MalleaboOptions extends Key {
  catalog: Catalog;
  store: DeltaStore;
  /**
   * What this user may have. `httpAccess(url)` loads it; create it once, like the store. You can also pass
   * the manifest itself. While that is null or undefined, nothing is shown. Leave the option out altogether
   * if everyone may have everything.
   */
  access?: Grants | (() => Promise<Grants>) | null;
  /** `httpAsk(url)` lets users change the screen by typing. Create it once, like the store. */
  ask?: Ask;
  /** The page to show, if your router decides. Leave it out to start on the first one. */
  page?: string;
  /** Called when the user opens a page. If you pass `page`, change it here. */
  onPage?(page: string): void;
  /** How long to wait for a pause in typing before a preview, in milliseconds. Defaults to 250. */
  pause?: number;
  /** Your kill switch: false shows the base UI and saves nothing. */
  enabled?: boolean;
}

interface Loaded {
  deltas: Delta[];
  grants: Grants | null;
  ready: boolean;
  error: Error | null;
}
const NOTHING: Loaded = { deltas: [], grants: null, ready: false, error: null };

/** Loads a user's deltas and gives you the UI plus the calls that change it. */
export function useMalleabo(options: MalleaboOptions): MalleaboUI {
  const { catalog, store, app, user, access, enabled = true, pause = 250 } = options;
  const fetchAccess = typeof access === "function" ? access : undefined;
  // One object per user and setup. Anything loaded for another one is never shown, not even for a frame.
  const scope = useMemo(() => ({ key: { app, user }, store, fetchAccess, enabled }), [app, user, store, fetchAccess, enabled]);
  const [state, setState] = useState<Loaded & { scope?: object }>(NOTHING);
  const { deltas, grants, ready, error } = state.scope === scope ? state : NOTHING;
  const latest = useRef<Delta[]>([]);
  const active = useRef<object | null>(null);
  const granted = useRef<object | null>(null);
  const loads = useRef(0);

  const load = useCallback(async (again: boolean) => {
    if (active.current !== scope) return; // a save that finished after the user changed
    const turn = ++loads.current, ask = scope.fetchAccess && (again || granted.current !== scope);
    try {
      const [deltas, fresh] = await Promise.all([scope.enabled ? scope.store.list(scope.key) : [], ask ? scope.fetchAccess!() : null]);
      if (turn !== loads.current) return;
      latest.current = deltas;
      if (ask) granted.current = scope;
      setState((was) => ({ scope, deltas, grants: ask ? fresh : was.scope === scope ? was.grants : null, ready: true, error: null }));
    } catch (e) {
      if (turn === loads.current) setState((was) => ({ ...(was.scope === scope ? was : NOTHING), scope, error: e as Error }));
    }
  }, [scope]);

  useEffect(() => {
    latest.current = [];
    active.current = scope;
    void load(true);
    return () => {
      active.current = granted.current = null;
      loads.current++;
    };
  }, [load, scope]);

  // `access: session?.access` is undefined while the session loads. That must not mean "no limits".
  const open = !("access" in options), may = fetchAccess ? grants : (access as Grants | null | undefined);
  const [chosen, setChosen] = useState<string>(), wanted = options.page ?? chosen;
  const mine = useMemo(() => {
    const allowed = open ? catalog : restrict(catalog, may ?? {});
    // A page this user may not have, or that is gone, falls back to their first one.
    return openPage(allowed, wanted !== undefined && allowed.pages && Object.hasOwn(allowed.pages, wanted) ? wanted : undefined);
  }, [catalog, open, may, wanted]);
  const { onPage } = options;
  const go = useCallback((page: string) => {
    if (!mine.pages || !Object.hasOwn(mine.pages, page)) throw new Error(`no page "${page}"`);
    setChosen(page);
    onPage?.(page);
  }, [mine, onPage]);

  /** Runs a change to the saved edits, then loads them again. */
  const change = useCallback(async (save: () => Promise<void>) => {
    if (!enabled) throw new Error("Customizing is switched off.");
    try {
      await save();
    } finally {
      await load(false); // on a stale write this pulls in the other device's change
    }
  }, [enabled, load]);

  const commit = useCallback(
    async (ops: Op[], why: string): Promise<Tree> => {
      if (!enabled) throw new Error("Customizing is switched off.");
      const tree = propose(mine, latest.current, ops);
      await change(() => store.append(scope.key, { id: crypto.randomUUID(), base: mine.version, why, ...(mine.page !== undefined && { page: mine.page }), ops }, latest.current.at(-1)?.id ?? null));
      return tree;
    },
    [mine, store, scope, change, enabled],
  );

  const { tree, conflicts } = useMemo(() => resolve(mine, deltas), [mine, deltas]);
  const undo = useCallback(async () => {
    const newest = latest.current.at(-1);
    await change(() => store.undo(scope.key));
    // Back to where the change was made: to see it undone, or because it came from opening this page.
    if (newest?.page !== undefined && newest.page !== mine.page && mine.pages && Object.hasOwn(mine.pages, newest.page) && newest.ops.some((op) => changesPage(mine, tree, op) || (op.op === "pin" && op.page === mine.page))) go(newest.page);
  }, [store, scope, change, mine, tree, go]);

  const last = useRef<{ scope: object; ids: string[] } | null>(null); // so "make that bigger" has something to mean
  const choose = useCallback(async ({ ops, undo: back, go: page }: Suggestion, text: string) => {
    if (back) return latest.current.length ? undo() : undefined;
    if (ops.length) {
      await commit(ops, text.slice(0, 90));
      last.current = { scope, ids: ops.flatMap((op) => ("id" in op && op.op !== "remove" ? [op.id] : [])) };
    }
    if (page !== undefined) go(page);
  }, [commit, undo, scope, go]);
  const { ask: listen } = options;

  /** Asks once per text and screen, so a preview and the request that follows share one answer. */
  const heard = useRef<{ scope: object; catalog: Catalog; seen: string; answer: Promise<Outcome> } | null>(null);
  const hear = useCallback((text: string): Promise<Outcome> => {
    if (!listen) throw new Error("useMalleabo needs the `ask` option for this.");
    if (!enabled) throw new Error("Customizing is switched off.");
    const seen = JSON.stringify([text, latest.current.map((d) => [d.id, d.off])]), was = heard.current;
    if (was?.scope === scope && was.catalog === mine && was.seen === seen) return was.answer;
    const answer = listen({ text, deltas: latest.current, last: last.current?.scope === scope ? last.current.ids : [], version: mine.version, ...(mine.page !== undefined && { page: mine.page }) }, { catalog: mine, tree });
    heard.current = { scope, catalog: mine, seen, answer };
    answer.catch(() => { if (heard.current?.answer === answer) heard.current = null; });
    return answer;
  }, [listen, enabled, scope, mine, tree]);

  // A model in the browser reads the options of a page before the first request on it.
  const screen = useRef(tree);
  screen.current = tree;
  useEffect(() => { if (ready && enabled) listen?.prepare?.({ catalog: mine, tree: screen.current }); }, [listen, mine, ready, enabled]);

  const [draft, setDraft] = useState<{ scope: object; outcome: Outcome } | null>(null);
  const typed = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => { typed.current++; clearTimeout(timer.current); }, [scope]);
  const preview = useCallback((text: string) => {
    const turn = ++typed.current, request = text.trim();
    clearTimeout(timer.current);
    if (request.length < 4) return setDraft(null);
    timer.current = setTimeout(async () => {
      const outcome = await hear(request).catch(() => null); // a failed preview is no preview. `ask` will report it.
      if (turn === typed.current) setDraft(outcome && { scope, outcome });
    }, pause);
  }, [hear, scope, pause]);
  const ask = useCallback(async (text: string): Promise<Outcome> => {
    typed.current++;
    clearTimeout(timer.current);
    try {
      const outcome = await hear(text.trim());
      if (outcome.kind === "do") await choose(outcome, text);
      return outcome;
    } finally {
      heard.current = null;
      setDraft(null);
    }
  }, [hear, choose]);

  const previewing = draft?.scope === scope ? draft.outcome : null;
  const shown = useMemo(() => {
    if (previewing?.kind !== "do" || !previewing.ops.length) return tree;
    try {
      return propose(mine, deltas, previewing.ops);
    } catch {
      return tree; // the screen changed in the meantime
    }
  }, [previewing, tree, mine, deltas]);

  const nav = useMemo((): Nav => {
    const pages = listPages(mine, shown), named = (id: string) => pages.find((p) => p.id === id)!;
    return {
      page: pages.find((p) => p.id === mine.page), pages, pills: (shown.pills ?? []).map(named),
      open(page) {
        const info = pages.find((p) => p.id === page);
        go(page);
        // It gets its pill, so they can find it again. If that can't be saved, the page still opens.
        if (info?.movable && !info.pinned && enabled) commit([{ op: "pin", page }], `Open ${info.name}`).catch(() => {});
      },
      pin: async (page, after) => void (await commit([{ op: "pin", page, ...(after !== undefined && { after }) }], named(page).pinned ? `Move ${named(page).name} in the sidebar` : `Add ${named(page).name} to the sidebar`)),
      unpin: async (page) => void (await commit([{ op: "unpin", page }], `Take ${named(page).name} out of the sidebar`)),
    };
  }, [mine, shown, go, commit, enabled]);

  return {
    ready, error, nav, tree: shown, conflicts, deltas, catalog: mine, commit, ask, preview, previewing, choose, undo,
    reload: useCallback(() => load(true), [load]),
    setOff: useCallback((id: string, off: boolean) => change(() => store.setOff(scope.key, id, off)), [store, scope, change]),
  };
}
