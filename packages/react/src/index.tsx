import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { propose, resolve, restrict, type Catalog, type Conflict, type Delta, type DeltaStore, type Grants, type Key, type Op, type Size, type Tree } from "@malleabo/core";
import type { Ask, Outcome, Suggestion } from "@malleabo/ai";

export { catalogFrom, malleable, type AppOptions, type Malleable, type MalleableOptions } from "./malleable.js";

/** One React component per widget name in the catalog. */
export type Components = Record<string, ComponentType<any>>;

const span: Record<Size, number> = { s: 3, m: 6, l: 12 };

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

/** Draws a resolved tree on a 12 column grid. */
export function Surface({ tree, components, app = {}, className }: { tree: Tree; components: Components; /** Values for each widget's `fixed` props. */ app?: Record<string, unknown>; className?: string }) {
  return (
    <div className={className} data-density={tree.density} style={{ display: "grid", gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gap: tree.density === "compact" ? 8 : 16 }}>
      {tree.nodes.map((node) => {
        const Widget = Object.hasOwn(components, node.type) ? components[node.type] : undefined;
        const names: readonly string[] = (Widget as any)?.malleable?.fixed ?? [];
        const fixed = Object.fromEntries(names.map((name) => [name, app[name]]));
        return (
          <section key={node.id} data-widget={node.type} data-size={node.size} style={{ gridColumn: `span ${span[node.size]}` }}>
            <Guard>{Widget ? <Widget {...node.props} {...fixed} /> : <p>No component for {node.type}</p>}</Guard>
          </section>
        );
      })}
    </div>
  );
}

export interface MalleaboUI {
  /** True once saved edits, and access if you use it, have loaded. */
  ready: boolean;
  /** Why the last load failed, or null. */
  error: Error | null;
  /** Loads saved edits and access again. Never rejects: a failure is reported in `error`. */
  reload(): Promise<void>;
  /** The screen to draw. Before saved edits load it is the base screen, or empty while access isn't known. */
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
  /** Does one of the suggestions from `ask`. */
  choose(suggestion: Suggestion, text: string): Promise<void>;
  commit(ops: Op[], why: string): Promise<Tree>;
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
  const { catalog, store, app, user, access, enabled = true } = options;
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
  const mine = useMemo(() => (open ? catalog : restrict(catalog, may ?? {})), [catalog, open, may]);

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
      await change(() => store.append(scope.key, { id: crypto.randomUUID(), base: mine.version, why, ops }, latest.current.at(-1)?.id ?? null));
      return tree;
    },
    [mine, store, scope, change, enabled],
  );

  const { tree, conflicts } = useMemo(() => resolve(mine, deltas), [mine, deltas]);
  const undo = useCallback(() => change(() => store.undo(scope.key)), [store, scope, change]);

  const last = useRef<{ scope: object; ids: string[] } | null>(null); // so "make that bigger" has something to mean
  const choose = useCallback(async ({ ops, undo: back }: Suggestion, text: string) => {
    if (back) return latest.current.length ? undo() : undefined;
    await commit(ops, text.slice(0, 90));
    last.current = { scope, ids: ops.flatMap((op) => (op.op === "density" || op.op === "remove" ? [] : [op.id])) };
  }, [commit, undo, scope]);
  const { ask: listen } = options;
  const ask = useCallback(async (text: string): Promise<Outcome> => {
    if (!listen) throw new Error("useMalleabo needs the `ask` option for this.");
    if (!enabled) throw new Error("Customizing is switched off.");
    const outcome = await listen({ text, deltas: latest.current, last: last.current?.scope === scope ? last.current.ids : [], version: mine.version });
    if (outcome.kind === "do") await choose(outcome, text);
    return outcome;
  }, [listen, enabled, scope, mine, choose]);

  return {
    ready, error, tree, conflicts, deltas, catalog: mine, commit, ask, choose, undo,
    reload: useCallback(() => load(true), [load]),
    setOff: useCallback((id: string, off: boolean) => change(() => store.setOff(scope.key, id, off)), [store, scope, change]),
  };
}
