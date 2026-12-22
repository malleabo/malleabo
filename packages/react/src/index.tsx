import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { propose, resolve, type Catalog, type Delta, type DeltaStore, type Key, type Op, type Size, type Tree } from "@malleabo/core";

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

/** Loads a user's deltas and gives you the UI plus the calls that change it. */
export function useMalleabo({ catalog, store, app, user, enabled = true }: { catalog: Catalog; store: DeltaStore; /** Your kill switch: false shows the base UI and saves nothing. */ enabled?: boolean } & Key) {
  const key = useMemo(() => ({ app, user }), [app, user]);
  const [deltas, setDeltas] = useState<Delta[]>([]);
  const [ready, setReady] = useState(false);
  const latest = useRef<Delta[]>([]);

  const refresh = useCallback(async () => {
    const next = await store.list(key);
    latest.current = next;
    setDeltas(next);
  }, [store, key]);

  useEffect(() => {
    let live = true;
    setReady(false);
    latest.current = [];
    setDeltas([]);
    if (!enabled) return;
    store.list(key).then((next) => {
      if (!live) return;
      latest.current = next;
      setDeltas(next);
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, [store, key, enabled]);

  const commit = useCallback(
    async (ops: Op[], why: string): Promise<Tree> => {
      if (!enabled) throw new Error("Customizing is switched off.");
      const tree = propose(catalog, latest.current, ops);
      try {
        await store.append(key, { id: crypto.randomUUID(), base: catalog.version, why, ops }, latest.current.length);
      } finally {
        await refresh(); // on a stale write this pulls in the other device's change
      }
      return tree;
    },
    [catalog, store, key, refresh, enabled],
  );

  const { tree, conflicts } = useMemo(() => resolve(catalog, deltas), [catalog, deltas]);
  return {
    ready, tree, conflicts, deltas, commit,
    undo: useCallback(async () => { await store.undo(key); await refresh(); }, [store, key, refresh]),
    setOff: useCallback(async (id: string, off: boolean) => { await store.setOff(key, id, off); await refresh(); }, [store, key, refresh]),
  };
}
