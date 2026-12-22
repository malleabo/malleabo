import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { propose, resolve, type Catalog, type Conflict, type Delta, type DeltaStore, type Key, type Op, type Size, type Tree } from "@malleabo/core";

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
  /** True once saved edits have loaded. `tree` is the base screen until then. */
  ready: boolean;
  /** Why the last load failed, or null. */
  error: Error | null;
  /** Loads saved edits again. Never rejects: a failure is reported in `error`. */
  reload(): Promise<void>;
  tree: Tree;
  /** Ops that no longer fit. Show these to the user. */
  conflicts: Conflict[];
  deltas: Delta[];
  commit(ops: Op[], why: string): Promise<Tree>;
  undo(): Promise<void>;
  setOff(id: string, off: boolean): Promise<void>;
}

/** Loads a user's deltas and gives you the UI plus the calls that change it. */
export function useMalleabo({ catalog, store, app, user, enabled = true }: { catalog: Catalog; store: DeltaStore; /** Your kill switch: false shows the base UI and saves nothing. */ enabled?: boolean } & Key): MalleaboUI {
  const key = useMemo(() => ({ app, user }), [app, user]);
  const [deltas, setDeltas] = useState<Delta[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const latest = useRef<Delta[]>([]);
  const active = useRef<Key | null>(null);
  const loads = useRef(0);

  const reload = useCallback(async () => {
    if (active.current !== key) return; // a save that finished after the user changed
    const load = ++loads.current;
    try {
      const next = await store.list(key);
      if (load !== loads.current) return;
      latest.current = next;
      setDeltas(next);
      setReady(true);
      setError(null);
    } catch (e) {
      if (load === loads.current) setError(e as Error);
    }
  }, [store, key]);

  useEffect(() => {
    setReady(false);
    setError(null);
    latest.current = [];
    setDeltas([]);
    if (!enabled) return;
    active.current = key;
    void reload();
    return () => {
      active.current = null;
      loads.current++;
    };
  }, [reload, key, enabled]);

  const commit = useCallback(
    async (ops: Op[], why: string): Promise<Tree> => {
      if (!enabled) throw new Error("Customizing is switched off.");
      const tree = propose(catalog, latest.current, ops);
      try {
        await store.append(key, { id: crypto.randomUUID(), base: catalog.version, why, ops }, latest.current.at(-1)?.id ?? null);
      } finally {
        await reload(); // on a stale write this pulls in the other device's change
      }
      return tree;
    },
    [catalog, store, key, reload, enabled],
  );

  const { tree, conflicts } = useMemo(() => resolve(catalog, deltas), [catalog, deltas]);
  return {
    ready, error, reload, tree, conflicts, deltas, commit,
    undo: useCallback(async () => { await store.undo(key); await reload(); }, [store, key, reload]),
    setOff: useCallback(async (id: string, off: boolean) => { await store.setOff(key, id, off); await reload(); }, [store, key, reload]),
  };
}
