/** Malleabo core: a base UI plus replayable deltas. No framework, and no I/O outside `browserStore`. */

export type Size = "s" | "m" | "l";
export type Value = string | number | boolean;

/** A list of allowed values, a whole-number range, or free text with a length cap. */
export type PropSpec = readonly Value[] | { min: number; max: number } | { maxLength: number };

export interface WidgetDef {
  about: string;
  sizes: readonly Size[];
  props: Record<string, PropSpec>;
  defaults: Record<string, Value>;
}

export interface Migration {
  /** Runs on deltas written for any version below this one. */
  to: number;
  /** Old widget name to new widget name. */
  renameWidget?: Record<string, string>;
  /** Old widget name to { old prop: new prop }. */
  renameProp?: Record<string, Record<string, string>>;
}

export interface Catalog {
  version: number;
  widgets: Record<string, WidgetDef>;
  migrations?: readonly Migration[];
  /** The screen a user starts from. Leave it out to start blank. */
  base?: Tree;
  /** Most widgets one screen may hold. Defaults to 40. */
  maxWidgets?: number;
}

export type Op =
  | { op: "insert"; id: string; type: string; props?: Record<string, Value>; size?: Size; after?: string }
  | { op: "set"; id: string; prop: string; value: Value }
  | { op: "move"; id: string; after?: string }
  | { op: "remove"; id: string }
  | { op: "density"; value: "comfortable" | "compact" };

export interface Delta {
  id: string;
  /** Catalog version this delta was written for. */
  base: number;
  /** Short label a person can recognise in their history. */
  why: string;
  ops: Op[];
  off?: boolean;
}

export interface Node {
  id: string;
  type: string;
  size: Size;
  props: Record<string, Value>;
}

export interface Tree {
  density: "comfortable" | "compact";
  nodes: Node[];
}

export interface Conflict {
  delta: string;
  op: number;
  message: string;
}

export const emptyTree = (): Tree => ({ density: "comfortable", nodes: [] });

export function defineCatalog<const C extends Catalog>(catalog: C): C {
  for (const [name, def] of Object.entries(catalog.widgets)) {
    if (!def.sizes.length) throw new Error(`${name} needs at least one size`);
    for (const [prop, value] of Object.entries(def.defaults)) checkProp(def, prop, value);
  }
  if (catalog.base) {
    const tree = emptyTree();
    for (const node of catalog.base.nodes) {
      try {
        apply(tree, { op: "insert", ...node }, catalog);
      } catch (e) {
        throw new Error(`base widget "${node.id}": ${(e as Error).message}`);
      }
    }
  }
  return catalog;
}

function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function widget(catalog: Catalog, type: string): WidgetDef {
  const def = own(catalog.widgets, type);
  if (!def) throw new Error(`widget "${type}" is not in version ${catalog.version} of the catalog`);
  return def;
}

function checkProp(def: WidgetDef, prop: string, value: unknown): void {
  const spec = prop === "title" ? { maxLength: 60 } : own(def.props, prop);
  if (!spec) throw new Error(`no prop "${prop}"`);
  if (Array.isArray(spec)) {
    if (!spec.includes(value)) throw new Error(`${prop} must be ${spec.join(" | ")}`);
  } else if ("maxLength" in spec) {
    if (typeof value !== "string" || value.length > spec.maxLength)
      throw new Error(`${prop} must be text of at most ${spec.maxLength} characters`);
  } else if ("min" in spec) {
    if (!Number.isInteger(value) || (value as number) < spec.min || (value as number) > spec.max)
      throw new Error(`${prop} must be a whole number from ${spec.min} to ${spec.max}`);
  }
}

function place(tree: Tree, node: Node, after?: string): void {
  let at = tree.nodes.length;
  if (after === "start") at = 0;
  else if (after) {
    at = tree.nodes.findIndex((n) => n.id === after) + 1;
    if (!at) throw new Error(`no widget "${after}" to go after`);
  }
  tree.nodes.splice(at, 0, node);
}

/** Applies one op in place, or throws and leaves the tree as it was. */
function apply(tree: Tree, op: Op, catalog: Catalog): void {
  if (op.op === "density") {
    if (op.value !== "comfortable" && op.value !== "compact") throw new Error("density must be comfortable | compact");
    tree.density = op.value;
    return;
  }
  if (op.op === "insert") {
    const def = widget(catalog, op.type);
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(op.id ?? "") || op.id === "start") throw new Error("id must be short kebab-case, and not \"start\"");
    if (tree.nodes.some((n) => n.id === op.id)) throw new Error(`id "${op.id}" is taken`);
    for (const [prop, value] of Object.entries(op.props ?? {})) checkProp(def, prop, value);
    const max = catalog.maxWidgets ?? 40;
    if (tree.nodes.length >= max) throw new Error(`a screen holds at most ${max} widgets`);
    const size = op.size ?? def.sizes[0]!;
    if (!def.sizes.includes(size)) throw new Error(`${op.type} sizes: ${def.sizes.join(", ")}`);
    place(tree, { id: op.id, type: op.type, size, props: { ...def.defaults, ...op.props } }, op.after);
    return;
  }
  const at = tree.nodes.findIndex((n) => n.id === op.id);
  const node = tree.nodes[at];
  if (!node) throw new Error(`no widget "${op.id}"`);
  if (op.op === "remove") tree.nodes.splice(at, 1);
  else if (op.op === "move") {
    if (op.after && op.after !== "start" && (op.after === op.id || !tree.nodes.some((n) => n.id === op.after)))
      throw new Error(`cannot move after "${op.after}"`);
    tree.nodes.splice(at, 1);
    place(tree, node, op.after);
  } else if (op.op === "set") {
    const def = widget(catalog, node.type);
    if (op.prop === "size") {
      if (!def.sizes.includes(op.value as Size)) throw new Error(`${node.type} sizes: ${def.sizes.join(", ")}`);
      node.size = op.value as Size;
    } else {
      checkProp(def, op.prop, op.value);
      node.props[op.prop] = op.value;
    }
  } else throw new Error(`unknown op "${(op as { op: string }).op}"`);
}

/** Rewrites an op written for version `base` so it fits the current catalog. */
function migrate(op: Op, base: number, tree: Tree, catalog: Catalog): Op {
  if (op.op !== "insert" && op.op !== "set") return op;
  const steps = (catalog.migrations ?? [])
    .filter((m) => m.to > base && m.to <= catalog.version)
    .sort((a, b) => a.to - b.to);
  if (!steps.length) return op;

  if (op.op === "insert") {
    let { type, props = {} } = op;
    for (const step of steps) {
      const names = own(step.renameProp, type);
      props = Object.fromEntries(Object.entries(props).map(([k, v]) => [own(names, k) ?? k, v]));
      type = own(step.renameWidget, type) ?? type;
    }
    return { ...op, type, props };
  }
  // A "set" names only the node, so walk its type back to what it was called at `base`.
  let type = tree.nodes.find((n) => n.id === op.id)?.type ?? "";
  for (const step of [...steps].reverse())
    type = Object.entries(step.renameWidget ?? {}).find(([, now]) => now === type)?.[0] ?? type;
  let prop = op.prop;
  for (const step of steps) {
    prop = own(own(step.renameProp, type), prop) ?? prop;
    type = own(step.renameWidget, type) ?? type;
  }
  return { ...op, prop };
}

/**
 * Replays deltas over the base UI. An op that no longer fits is reported, never
 * silently dropped, and the rest still apply. For layers, pass them in order:
 * resolve(catalog, [...org, ...user, ...device]).
 */
export function resolve(catalog: Catalog, deltas: readonly Delta[], base: Tree = catalog.base ?? emptyTree()): { tree: Tree; conflicts: Conflict[] } {
  const tree = structuredClone(base);
  const conflicts: Conflict[] = [];
  for (const delta of deltas) {
    if (delta.off) continue;
    delta.ops.forEach((op, i) => {
      try {
        apply(tree, migrate(op, delta.base, tree, catalog), catalog);
      } catch (e) {
        conflicts.push({ delta: delta.id, op: i, message: (e as Error).message });
      }
    });
  }
  return { tree, conflicts };
}

/** Validates new ops against the current UI, all or nothing. Run this on the server too. */
export function propose(catalog: Catalog, deltas: readonly Delta[], ops: readonly Op[], base?: Tree): Tree {
  if (!Array.isArray(ops) || !ops.length) throw new Error("ops must be a non-empty array");
  const { tree } = resolve(catalog, deltas, base);
  ops.forEach((op, i) => {
    try {
      apply(tree, op, catalog);
    } catch (e) {
      throw new Error(`op ${i}: ${(e as Error).message}. Nothing was applied.`);
    }
  });
  return tree;
}

export interface ReleaseReport {
  users: number;
  broken: { user: string; conflicts: Conflict[] }[];
}

/** Replays every user's deltas on the next catalog and lists edits that work today but would break. */
export function checkRelease(
  current: Catalog,
  next: Catalog,
  users: Iterable<{ user: string; deltas: readonly Delta[] }>,
): ReleaseReport {
  const report: ReleaseReport = { users: 0, broken: [] };
  for (const { user, deltas } of users) {
    report.users++;
    const known = new Set(resolve(current, deltas).conflicts.map((c) => `${c.delta}/${c.op}`));
    const conflicts = resolve(next, deltas).conflicts.filter((c) => !known.has(`${c.delta}/${c.op}`));
    if (conflicts.length) report.broken.push({ user, conflicts });
  }
  return report;
}

/** Whose deltas. On a server, `app` and `user` must come from your session, never from the request body. */
export interface Key {
  app: string;
  user: string;
}

export class StaleError extends Error {
  constructor() {
    super("Another device saved a change first. Reload and try again.");
  }
}

/** Where deltas live: `browserStore()`, `httpStore(url)` from `@malleabo/core/http`, or your own. */
export interface DeltaStore {
  list(key: Key): Promise<Delta[]>;
  /** `seen` is the id of the newest delta the caller had, or null for none. Throws StaleError if that is out of date. */
  append(key: Key, delta: Delta, seen: string | null): Promise<void>;
  setOff(key: Key, id: string, off: boolean): Promise<void>;
  /** Removes the newest delta. */
  undo(key: Key): Promise<void>;
}

/**
 * Keeps deltas in this browser, with no server. They don't follow the user to another device, and
 * clearing site data removes them. Pass `sessionStorage` to forget them when the tab closes.
 */
export function browserStore(storage?: Pick<Storage, "getItem" | "setItem">): DeltaStore {
  const box = () => storage ?? localStorage; // looked up on use, so this can be created during server rendering
  const name = (key: Key) => `malleabo:${JSON.stringify([key.app, key.user])}`;
  const read = (key: Key): Delta[] => JSON.parse(box().getItem(name(key)) ?? "[]");
  const write = (key: Key, deltas: Delta[]) => box().setItem(name(key), JSON.stringify(deltas));
  return {
    list: async (key) => read(key),
    append: async (key, delta, seen) => {
      const deltas = read(key);
      if ((deltas.at(-1)?.id ?? null) !== seen) throw new StaleError();
      write(key, [...deltas, delta]);
    },
    setOff: async (key, id, off) => write(key, read(key).map((d) => (d.id === id ? { ...d, off } : d))),
    undo: async (key) => write(key, read(key).slice(0, -1)),
  };
}

/** Keeps deltas until the page or process ends. For tests and previews. */
export function memoryStore(): DeltaStore {
  const rows = new Map<string, string>();
  return browserStore({ getItem: (k) => rows.get(k) ?? null, setItem: (k, v) => void rows.set(k, v) });
}
