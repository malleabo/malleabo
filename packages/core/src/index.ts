/** Malleabo core: a base UI plus replayable deltas. No framework, and no I/O outside `browserStore`. */

export type Size = "s" | "m" | "l";
export type Value = string | number | boolean;

/** A list of allowed values, a whole-number range, or free text with a length cap. */
export type PropSpec = readonly Value[] | { min: number; max: number } | { maxLength: number };

export interface WidgetDef {
  /** What people call it, such as "Orders to ship". Made from the widget's key if left out. */
  name?: string;
  /** What it shows, in one plain sentence. The AI goes by this, so say what someone would look here for. */
  about: string;
  sizes: readonly Size[];
  props: Record<string, PropSpec>;
  defaults: Record<string, Value>;
  /** What a prop's values mean, such as { metric: { aov: "Average order value" } }. The AI only sees those the user may have. */
  meanings?: Record<string, Record<string, string>>;
}

/** Something about the page as a whole, such as its theme or the period it covers. Your app decides what it does. */
export interface Setting {
  /** What it changes, in a few words. The AI goes by this. */
  about: string;
  /** The choices. The first is the default. */
  values: readonly Value[];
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
  /** Choices for the whole page. Read the current ones from `tree.settings`. */
  settings?: Record<string, Setting>;
  migrations?: readonly Migration[];
  /** The screen a user starts from. Leave it out to start blank. */
  base?: Tree;
  /** Most widgets one screen may hold. Defaults to 40. */
  maxWidgets?: number;
}

export type Op =
  | { op: "insert"; id: string; type: string; props?: Record<string, Value>; size?: Size; after?: string }
  | { op: "set"; id: string; prop: string; value: Value }
  | { op: "resize"; id: string; size: Size }
  | { op: "move"; id: string; after?: string }
  | { op: "remove"; id: string }
  | { op: "density"; value: "comfortable" | "compact" }
  | { op: "setting"; name: string; value: Value };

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
  /** The value of every setting in the catalog. Left out if it has none. */
  settings?: Record<string, Value>;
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
    for (const [prop, meanings] of Object.entries(def.meanings ?? {})) {
      const spec = own(def.props, prop), odd = Object.keys(meanings).find((v) => !Array.isArray(spec) || !spec.map(String).includes(v));
      if (odd) throw new Error(`${name}: a meaning for "${odd}", which isn't a value of ${prop}`);
    }
  }
  for (const [name, { values }] of Object.entries(catalog.settings ?? {})) if (!values.length) throw new Error(`setting ${name} needs at least one value`);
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

/** The values of one prop a user may have. */
export type Limit = readonly Value[] | { min: number; max: number };

/**
 * What one user may have, as plain JSON: `true` for a whole widget, or limits on some of its props.
 * A widget that isn't listed is not allowed. This is the manifest a server sends to the browser.
 */
export type Grants = Record<string, true | Record<string, true | Limit>>;

/** The unrestricted catalog behind one made by `restrict`. Kept out of the object so it can't end up in a prompt. */
const whole = new WeakMap<Catalog, Catalog>();

/** The part of a prop's rule that a limit leaves, or null if nothing is left. */
function overlap(spec: PropSpec, limit: Limit): Limit | null {
  if (typeof limit !== "object" || !limit) return null; // a manifest is outside data, so it may hold anything
  if (Array.isArray(spec) && Array.isArray(limit)) {
    const left = spec.filter((v) => limit.includes(v));
    return left.length ? left : null;
  }
  if ("min" in spec && "min" in limit) {
    const left = { min: Math.max(spec.min, limit.min), max: Math.min(spec.max, limit.max) };
    return left.min <= left.max ? left : null;
  }
  return null;
}

/**
 * The catalog as one user may use it: fewer widgets, fewer values, and a base screen without the rest.
 * Use the result everywhere in place of the catalog, including in prompts. When in doubt it leaves a widget out.
 */
export function restrict(catalog: Catalog, grants: Grants): Catalog {
  const widgets: Record<string, WidgetDef> = {};
  for (const [name, def] of Object.entries(catalog.widgets)) {
    const grant = own(grants, name);
    if (!grant) continue;
    const props = { ...def.props }, defaults = { ...def.defaults }, meanings = { ...def.meanings };
    const fits = grant === true || Object.entries(grant).every(([prop, limit]) => {
      const spec = own(def.props, prop);
      if (spec && limit === true) return true;
      const left = spec && overlap(spec, limit as Limit);
      if (!left) return false;
      props[prop] = left;
      if (meanings[prop] && Array.isArray(left)) meanings[prop] = Object.fromEntries(Object.entries(meanings[prop]!).filter(([v]) => left.map(String).includes(v)));
      if (!allowed(left, defaults[prop])) defaults[prop] = "min" in left ? left.min : left[0]!;
      return true;
    });
    if (fits) widgets[name] = { ...def, props, defaults, ...(def.meanings && { meanings }) };
  }
  const full = whole.get(catalog) ?? catalog, mine: Catalog = { ...catalog, widgets };
  whole.set(mine, full);
  if (full.base) mine.base = { ...full.base, nodes: full.base.nodes.filter((n) => visible(mine, n)) };
  return mine;
}

/** Whether a restricted catalog leaves a widget on the screen. */
function visible(mine: Catalog, node: Node): boolean {
  const def = own(mine.widgets, node.type), before = whole.get(mine)?.widgets[node.type];
  return !!def && Object.entries(def.props).every(([prop, spec]) => spec === before?.props[prop] || allowed(spec, node.props[prop]));
}

/** A server's rule for one user: every widget they may have, with `true` or limits on its props. */
export type AccessRule<User> = (user: User) => Record<string, boolean | Record<string, true | Limit>>;

export interface Access<User> {
  /** What to send to this user's browser. */
  manifest(user: User): Grants;
  /** Whether this user may have this data. Call it in your data endpoints: that check is the real lock. */
  allows(user: User, widget: string, props?: Record<string, unknown>): boolean;
}

/**
 * Turns one server-side rule into the browser's manifest and a check for data endpoints. Widgets the
 * rule doesn't mention are not allowed. A name or value that isn't in the catalog throws, because a
 * misspelled limit would otherwise limit nothing.
 */
export function defineAccess<User>(catalog: Catalog, rule: AccessRule<User>): Access<User> {
  const manifest = (user: User): Grants => {
    const grants: Grants = {};
    for (const [name, given] of Object.entries(rule(user))) {
      const def = own(catalog.widgets, name);
      if (!def) throw new Error(`access rule: no widget "${name}" in the catalog`);
      if (!given) continue;
      const limits: Record<string, Limit> = {};
      for (const [prop, limit] of Object.entries(given === true ? {} : given)) {
        const spec = own(def.props, prop);
        if (!spec) throw new Error(`access rule: ${name} has no prop "${prop}"`);
        if (limit === true) continue;
        const edges = "min" in limit ? [limit.min, limit.max] : limit, odd = "maxLength" in spec ? "a limit on free text" : edges.find((v) => !allowed(spec, v));
        if (odd !== undefined) throw new Error(`access rule: ${name}.${prop} can't be ${odd}`);
        limits[prop] = limit;
      }
      grants[name] = Object.keys(limits).length ? limits : true;
    }
    return grants;
  };
  return {
    manifest,
    allows(user, widget, props = {}) {
      const grants = manifest(user), def = own(restrict(catalog, grants).widgets, widget), grant = own(grants, widget);
      if (!def || !grant) return false;
      // A limited prop has to be named, so forgetting to pass it can't open the door.
      if (grant !== true && Object.keys(grant).some((prop) => !Object.hasOwn(props, prop))) return false;
      return Object.entries(props).every(([prop, value]) => allowed(own(def.props, prop), value));
    },
  };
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
  const spec = own(def.props, prop) ?? (prop === "title" ? { maxLength: 60 } : undefined); // a widget's own "title" comes first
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

function allowed(spec: PropSpec | undefined, value: unknown): boolean {
  if (!spec) return false;
  try {
    checkProp({ about: "", sizes: [], props: { value: spec }, defaults: {} }, "value", value);
    return true;
  } catch {
    return false;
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
  if (op.op === "setting") {
    const setting = own(catalog.settings, op.name);
    if (!setting) throw new Error(`no setting "${op.name}"`);
    if (!setting.values.includes(op.value)) throw new Error(`${op.name} must be ${setting.values.join(" | ")}`);
    tree.settings = { ...tree.settings, [op.name]: op.value };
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
    checkProp(def, op.prop, op.value);
    node.props[op.prop] = op.value;
  } else if (op.op === "resize") {
    const def = widget(catalog, node.type);
    if (!def.sizes.includes(op.size)) throw new Error(`${node.type} sizes: ${def.sizes.join(", ")}`);
    node.size = op.size;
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
 *
 * With a catalog from `restrict`, widgets the user may not have are left out at the end, so the rest
 * keep their places. The user's own ones are reported, and return if access does.
 */
export function resolve(catalog: Catalog, deltas: readonly Delta[], base?: Tree): { tree: Tree; conflicts: Conflict[] } {
  const { tree, conflicts, added } = replay(catalog, deltas, base);
  if (whole.has(catalog))
    tree.nodes = tree.nodes.filter((n) => {
      if (visible(catalog, n)) return true;
      const by = added.get(n.id);
      if (by) conflicts.push({ ...by, message: `widget "${n.type}" isn't available to you` });
      return false;
    });
  return { tree, conflicts };
}

/** Replays deltas on the unrestricted catalog, and remembers which op added each widget. */
function replay(mine: Catalog, deltas: readonly Delta[], base?: Tree): { tree: Tree; conflicts: Conflict[]; added: Map<string, { delta: string; op: number }> } {
  const catalog = whole.get(mine) ?? mine, tree = structuredClone(base ?? catalog.base ?? emptyTree());
  if (catalog.settings) tree.settings = { ...Object.fromEntries(Object.entries(catalog.settings).map(([name, s]) => [name, s.values[0]!])), ...tree.settings };
  const conflicts: Conflict[] = [], added = new Map<string, { delta: string; op: number }>();
  for (const delta of deltas) {
    if (delta.off) continue;
    delta.ops.forEach((saved, i) => {
      try {
        let op = migrate(saved, delta.base, tree, catalog);
        // Values the user left out were filled in from their own defaults, which may differ from the app's.
        if (op.op === "insert" && mine !== catalog) op = { ...op, props: { ...own(mine.widgets, op.type)?.defaults, ...op.props } };
        apply(tree, op, catalog);
        if (op.op === "insert") added.set(op.id, { delta: delta.id, op: i });
      } catch (e) {
        conflicts.push({ delta: delta.id, op: i, message: (e as Error).message });
      }
    });
  }
  return { tree, conflicts, added };
}

/** Validates new ops against the current UI, all or nothing. Run this on the server too. */
export function propose(catalog: Catalog, deltas: readonly Delta[], ops: readonly Op[], base?: Tree): Tree {
  if (!Array.isArray(ops) || !ops.length) throw new Error("ops must be a non-empty array");
  const { tree } = replay(catalog, deltas, base), hides = (n: Node) => whole.has(catalog) && !visible(catalog, n);
  ops.forEach((op: Op, i) => {
    try {
      const named = [op.op === "insert" || op.op === "density" || op.op === "setting" ? undefined : op.id, op.op === "insert" || op.op === "move" ? op.after : undefined];
      const secret = tree.nodes.find((n) => named.includes(n.id) && hides(n));
      if (secret) throw new Error(`no widget "${secret.id}"`);
      apply(tree, op, catalog);
    } catch (e) {
      throw new Error(`op ${i}: ${(e as Error).message}. Nothing was applied.`);
    }
  });
  tree.nodes = tree.nodes.filter((n) => !hides(n));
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
