import type { ComponentType } from "react";
import { defineCatalog, propose, type Catalog, type Migration, type Setting, type Size, type Value, type WidgetDef } from "@malleabo/core";

// The brackets keep a union such as "paid" | "overdue" together, so a list may hold all of its values.
type Spec<T> = [T] extends [number] ? readonly T[] | { min: number; max: number } : [T] extends [string] ? readonly T[] | { maxLength: number } : readonly T[];
type Editable<P> = { [K in keyof P]?: Spec<NonNullable<P[K]>> };

export interface MalleableOptions<P> {
  /** What people call it. Made from the widget's key if left out. */
  name?: string;
  /** What it shows, in one plain sentence. The AI goes by this. */
  about: string;
  sizes: readonly Size[];
  /** Props a user may change, and the values allowed. */
  props?: Editable<P>;
  /**
   * Values for a widget whose props don't say. Otherwise a list's first value, or the lowest number. Use
   * `undefined` to leave an optional prop out, as in { room: undefined }.
   */
  defaults?: Partial<P>;
  /** What the values mean, such as { metric: { aov: "Average order value" } }. The AI only sees those the user may have. */
  meanings?: { [K in keyof P]?: Record<string, string> };
  /** Props only your app supplies, through <Surface app={...}>. Users and the AI never see them. */
  fixed?: readonly (keyof P & string)[];
}

export type Malleable<P> = ComponentType<P> & { malleable: WidgetDef & { fixed: readonly string[] } };

/** Marks an existing component as something users can place and adjust. The component itself doesn't change. */
export function malleable<P extends object>(Widget: ComponentType<P>, options: MalleableOptions<P>): Malleable<P> {
  const { name, about, sizes, props = {}, fixed = [], meanings } = options;
  const both = fixed.find((name) => Object.hasOwn(props, name));
  if (both) throw new Error(`${both} can't be both fixed and editable`);
  const defaults: Record<string, Value> = {};
  for (const [name, spec] of Object.entries(props) as [string, any][])
    if (!(options.defaults && Object.hasOwn(options.defaults, name) && (options.defaults as Record<string, unknown>)[name] === undefined)) defaults[name] = (options.defaults as Record<string, Value> | undefined)?.[name] ?? (Array.isArray(spec) ? spec[0] : "min" in spec ? spec.min : "");
  const Wrapped = (p: P) => <Widget {...p} />;
  return Object.assign(Wrapped, { malleable: { ...(name && { name }), about, sizes, props: props as WidgetDef["props"], defaults, fixed, ...(meanings && { meanings: meanings as WidgetDef["meanings"] }) } });
}

export interface AppOptions {
  version: number;
  /** Your current screen, in order. This is what a user sees before they change anything. */
  base?: readonly { id: string; type: string; size?: Size; props?: Record<string, Value> }[];
  /** Choices for the whole page, such as a theme. Read the current ones from `ui.tree.settings`. */
  settings?: Record<string, Setting>;
  migrations?: readonly Migration[];
  maxWidgets?: number;
}

/** Builds the catalog from your wrapped components. Only what you list here can ever appear. */
export function catalogFrom<C extends Record<string, Malleable<any>>>(options: AppOptions, components: C): { catalog: Catalog; components: C } {
  const { base = [], ...rest } = options;
  const widgets = Object.fromEntries(
    Object.entries(components).map(([name, c]) => {
      const { fixed: _, ...def } = c.malleable;
      return [name, def];
    }),
  );
  const catalog: Catalog = { ...rest, widgets };
  if (base.length) catalog.base = propose(catalog, [], base.map((n) => ({ op: "insert" as const, ...n })));
  return { catalog: defineCatalog(catalog), components };
}
