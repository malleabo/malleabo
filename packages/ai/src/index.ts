/**
 * Turns what a user types into changes to their screen, with a decision model such as Clef, Jev or Gemini Decision.
 *
 * A catalog only allows so many changes, so every request is a multiple-choice question. Code writes the
 * questions from the catalog and the current screen, the model picks answers, and code turns the answers
 * into ops. The model never writes anything, so it can't ask for a widget or a value that doesn't exist.
 */
import { beyond } from "./beyond.js";
import { NAV, aboutPages, going, heedMenu, menuQuestions, offPage, respell, thisPage } from "./pages.js";
import { alone, chat, clausesOf, complete, pointing, said, upward } from "./clauses.js";
import { changesPage, listPages, propose, type PageInfo, type Catalog, type Node, type Op, type PropSpec, type Size, type Tree, type Value, type WidgetDef } from "@malleabo/core";

/* ---------- decision models ---------- */

export type Question =
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "noul"; instructions: string };
export type Answer =
  | { type: "choice"; choice: string; probabilities: Record<string, number> }
  | { type: "noul"; noul: number };
/** Answers every question about `state`, by name. `clef`, `jev` and `gemini` from `@malleabo/ai/server` make one. */
export type Decider = (state: unknown, questions: Record<string, Question>) => Promise<Record<string, Answer>>;

/* ---------- what comes back ---------- */

/** One change in plain words, ready to apply. */
export interface Suggestion {
  label: string;
  /** Empty for "undo" and for opening a page, which aren't ops. */
  ops: Op[];
  undo?: true;
  /** Open this page, after making the changes. */
  go?: string;
  p: number;
}
export type Outcome =
  /** Sure enough to do it. `unsure` holds the parts of a longer request that weren't clear, and weren't done. */
  | ({ kind: "do"; unsure?: string[] } & Suggestion)
  /** Not sure. Offer these as buttons. */
  | { kind: "ask"; options: Suggestion[] }
  /** The screen is already like that. */
  | { kind: "same"; label: string }
  /**
   * `missing`: this app, or this user's part of it, doesn't have that. `absent`: they want something gone or
   * changed that isn't on their screen. `locked`: they may not change that, such as a page that isn't malleable.
   * `no-room`: with these widths, the two can't be placed like that. `off-topic`: not something a screen can do.
   */
  | { kind: "cant"; reason: "missing" | "absent" | "locked" | "no-room" | "off-topic" };

export interface Request {
  text: string;
  /** The user's own catalog, opened on the page they are on, and that screen: `ui.catalog` and `ui.tree`. */
  catalog: Catalog;
  tree: Tree;
  /** Ids of the widgets the last change touched, so "make that bigger" has something to mean. */
  last?: readonly string[];
  /** What the app is, in a few words. */
  about?: string;
  /** Where a new widget goes when they don't say. Defaults to "end". */
  place?: "start" | "end";
}

/** How sure to be before acting, and before offering a guess. Measured with Clef; check them for another model. */
export interface Limits {
  act: number;
  ask: number;
}
export const LIMITS: Limits = { act: 0.37, ask: 0.15 };

const SCREEN = {
  compact: ["Tighter: fit more on the screen, smaller gaps", "Make everything more compact"],
  roomy: ["Roomier: it all feels crowded, bigger gaps", "Give everything more room"],
  undo: ["Go back: take back the last change", "Undo the last change"],
  clear: ["Wipe it: remove every widget and start again", "Remove everything"],
} as const;
type Screen = keyof typeof SCREEN;
/** An empty page takes a word that says so. "log me out" isn't one. */
const WIPES = /\b(?:all|every(?:thing|one)?|each|clear|clean|empty|blank|wipe|erase|reset|scratch|fresh|start (?:over|again|from)|begin again|nothing|bare|whole|entire|lot|rest)\b/i;
const MOVES = {
  remove: ["Take one thing off the screen. They say it can go, is pointless, isn't wanted or isn't needed any more", "Remove"],
  bigger: ["Make one thing larger. They say it is too small, squashed or hard to read", "Make bigger:"],
  smaller: ["Make one thing smaller. They say it is too big or takes up too much space", "Make smaller:"],
  first: ["Move one thing to the top, or above the rest", "Move to the top:"],
  last: ["Move one thing to the bottom, or below the rest", "Move to the bottom:"],
} as const;
type Move = keyof typeof MOVES;

export { matchWords } from "./words.js";

const titled = (type: string, def: WidgetDef) => def.name ?? words(type);
const words = (name: string) => name.replace(/(?<=[a-z0-9])(?=[A-Z])/g, " ").replace(/[_-]/g, " ").toLowerCase();
const range = (spec: PropSpec): spec is { min: number; max: number } => "min" in spec;
/** Props a request can set by choosing. Free text is left to forms. */
const choosable = (def: WidgetDef) => Object.entries(def.props).filter(([, spec]) => !("maxLength" in spec)) as [string, readonly Value[] | { min: number; max: number }][];

const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, dozen: 12, fifteen: 15, twenty: 20, thirty: 30, fifty: 50, hundred: 100 };
const numbers = (text: string) => [...text.toLowerCase().matchAll(/\d+|[a-z]+/g)].map(([t]) => (/^\d/.test(t) ? Number(t) : NUMBERS[t])).filter((n) => n !== undefined);

/** What the app says a value means, if it says. */
const meaning = (def: WidgetDef, prop: string, value: Value) => def.meanings?.[prop]?.[String(value)];

/** A widget on the screen, as the model and the user know it. */
function describe(node: Node, catalog: Catalog): string {
  const def = catalog.widgets[node.type]!, shown = choosable(def).filter(([p]) => node.props[p] !== undefined).map(([p, spec]) => `${words(p)} ${words(String(node.props[p]))}`);
  return `${node.props.title && !def.props.title ? `"${node.props.title}". ` : ""}${titled(node.type, def)}: ${def.about}${shown.length ? ` (${shown.join(", ")})` : ""}`;
}

/** Words for a widget with these values, for labels: "kpi, revenue". `numbers` adds those too: "visits, room 2". */
function name(type: string, props: Record<string, Value>, def: WidgetDef, numbers = false): string {
  const said = choosable(def).filter(([p]) => (typeof props[p] === "string" && props[p] !== "all") || (numbers && typeof props[p] === "number")).map(([p]) => (typeof props[p] === "number" ? `${words(p)} ${props[p]}` : words(String(props[p]))));
  return [titled(type, def), ...said].join(", ");
}

/**
 * A widget as separate options: on its own, and once for each value of its first list of words. "One big
 * number" says little, but "kpi: metric conversion" is something a model can match a request against.
 */
function variants(type: string, def: WidgetDef): { key: string; prop?: string; value?: Value; text: string }[] {
  const base = { key: type, text: `${titled(type, def)}: ${def.about}` };
  const first = choosable(def).find((x): x is [string, readonly Value[]] => !range(x[1]) && typeof x[1][0] === "string");
  if (!first) return [base];
  const [prop, spec] = first;
  return [base, ...spec.map((value) => ({ key: `${type}: ${value}`, prop, value, text: `${titled(type, def)}, ${meaning(def, prop, value) ? `${words(String(value))}: ${meaning(def, prop, value)}` : `${words(prop)} ${words(String(value))}. ${def.about}`}` }))];
}

/** Pages to choose from. With only one, there is nowhere to go. */
const pagesOf = ({ catalog, tree }: Request) => { const pages = listPages(catalog, tree); return pages.length > 1 ? pages : []; };
/** What opening a page changes: it gets its pill, so they can find it again. Not if it has none to give. */
const opening = ({ id, pinned, movable }: PageInfo): Op[] => (movable && !pinned ? [{ op: "pin", page: id }] : []);
/** Pages whose pill is there, or could be. With two or more, they have an order. */
const pillsOf = (pages: readonly PageInfo[]) => { const pills = pages.filter((p) => p.pinned || p.movable); return pills.length > 1 ? pills : []; };
/** Widgets that can be on more than one side. */
const dockable = (catalog: Catalog) => Object.entries(catalog.widgets).filter(([, def]) => (def.sides?.length ?? 0) > 1);

/** Words that place one thing by another. They are exact, so there is no need to ask how. */
const RELATIONS = {
  // "swap the sales graph for visits" puts something else there.
  swap: [/\b(swap|switch|trade|exchange)\b(?!.*\bfor\b)/i, ""],
  above: [/\b(above|on top of|over the)\b/i, "above"],
  below: [/\b(below|under|underneath|beneath)\b/i, "below"],
  before: [/\b(left of|before|in front of)\b/i, "to the left of"],
  next: [/\b(next to|beside|besides|alongside|right of|after|behind)\b/i, "next to"],
} as const;
type Relation = keyof typeof RELATIONS;
/** "above everything else" and "below the rest" are the top and the bottom, not a place by another widget. */
const BY_ALL = /\b(above|on top of|over|below|under|underneath|beneath|before|after)\s+(\w+\s+){0,2}?(everything|anything|all|rest|others?)\b/i;
const relationIn = ({ text, ...request }: Request) => (BY_ALL.test(text) || (/\b(sidebar|side bar|menu|navigation|nav|tabs?|pills?|chips?)\b/i.test(text) && calledPages({ text, ...request }).length) ? undefined : (Object.keys(RELATIONS) as Relation[]).find((k) => RELATIONS[k][0].test(text)));

/* ---------- questions ---------- */

/** Every question about one request. All are answered together, in one call. */
export function questions(request: Request): Record<string, Question> {
  const { text, catalog, tree } = request, pages = pagesOf(request), sided = dockable(catalog), sides = [...new Set(sided.flatMap(([, def]) => def.sides!))];
  const side = Object.entries(catalog.widgets).filter(([, def]) => def.sides).map(([type, def]) => titled(type, def));
  const settings = Object.entries(catalog.settings ?? {});
  const widgets = Object.entries(catalog.widgets), out: Record<string, Question> = {
    intent: {
      type: "choice",
      instructions: "The user typed this into their dashboard. What should happen to the dashboard?",
      criteria: {
        show: `Show something, or change what a widget shows: which items, which period, how many, what kind of chart. Any topic, question, worry or problem that a widget would inform them about counts${side.length ? `. So does bringing back the ${side.join(" or ")}` : ""}`,
        ...Object.fromEntries(Object.entries(MOVES).map(([k, [meaning]]) => [k, meaning])),
        ...(pages.length && { go: `Open another page. They name one of the app's pages (${pages.map((p) => p.name).join(", ")}) or ask to go there` }),
        ...(pages.some((p) => p.movable) && { pin: "Add a page to the sidebar or menu, or show its pill, tab, button or link. They mention one of those", unpin: "Take a page out of the sidebar or menu, or hide its pill, tab, button or link" }),
        ...(pillsOf(pages).length && { order: "Change the order of the pages in the sidebar or menu: put one first, last, above or below another one, or swap two. They name a page, the sidebar or the menu" }),
        ...(sided.length && { dock: `Move the ${sided.map(([type, def]) => titled(type, def)).join(" or ")} to another side of the screen: ${sides.join(", ")}` }),
        screen: `Change the screen as a whole: tighter, roomier, undo, or wipe everything${settings.map(([, s]) => `. Or its ${s.about}: ${s.values.map((v) => words(String(v))).join(", ")}`).join("")}`,
        other: "Nothing. They want advice, a reason why, a prediction, a file, small talk, or a job done in the business, such as sending, paying, booking or cancelling",
      },
    },
    several: { type: "noul", instructions: "Does the user ask for two or more separate things, or name two or more widgets?" },
    screen: { type: "choice", instructions: "If they want to change the screen as a whole, how?", criteria: { ...Object.fromEntries(Object.entries(SCREEN).map(([k, [meaning]]) => [k, meaning])), ...(settings.length && { other: `Something else, such as its ${settings.map(([, s]) => s.about).join(" or ")}` }) } },
    widget: {
      type: "choice",
      instructions: "Which of these shows what the user is talking about? Go by what they need to know, not by matching words.",
      criteria: { ...Object.fromEntries(widgets.flatMap(([type, def]) => variants(type, def).map((v) => [v.key, v.text]))), missing: "None of them: what they want to see isn't here" },
    },
  };
  if (tree.nodes.length)
    out.target = {
      type: "choice",
      instructions: "Which widget on the user's screen are they talking about?",
      criteria: {
        ...Object.fromEntries(tree.nodes.map((n) => [n.id, describe(n, catalog)])),
        "(that)": 'They point without saying which: "this", "that one", "it"',
        "(absent)": "Something that isn't on the screen",
      },
    };
  if (pages.length)
    out.page = {
      type: "choice",
      instructions: "Which page of the app do they name?",
      criteria: { ...Object.fromEntries(pages.map((p) => [p.id, p.about ? `${p.name}: ${p.about}` : p.name])), "(none)": "They don't name a page, or it isn't in this list" },
    };
  const pills = pillsOf(pages);
  if (pills.length) {
    out.moved = { type: "choice", instructions: "If they want another order of the pages in the sidebar, which page should move?", criteria: { ...Object.fromEntries(pills.map((p) => [p.id, p.name])), "(none)": "They don't say which page should move" } };
    out.spot = {
      type: "choice",
      instructions: "Where among the other pages in the sidebar should it go?",
      criteria: {
        first: "First, at the top, above all the others",
        last: "Last, at the bottom, below all the others",
        ...Object.fromEntries(pills.flatMap((p) => [[`above ${p.id}`, `Above or before ${p.name}`], [`below ${p.id}`, `Below or after ${p.name}`], [`swap ${p.id}`, `Trade places with ${p.name}`]])),
        alphabet: "Sort all of them by name, from A to Z",
        "(unsaid)": "They don't say where",
      },
    };
  }
  if (sided.length) out.side = { type: "choice", instructions: "Which side of the screen do they name?", criteria: { ...Object.fromEntries(sides.map((s) => [s, s])), "(unsaid)": "They don't name a side" } };
  for (const [name, { about, values }] of settings)
    out[`setting:${name}`] = {
      type: "choice",
      instructions: `Which ${about} do they ask for?`,
      criteria: { ...Object.fromEntries(values.map((v) => [String(v), words(String(v))])), "(unsaid)": `They don't mention the ${about}` },
    };
  const onPage = tree.nodes.filter((n) => !n.side);
  const relation = relationIn(request);
  if (relation && onPage.length) {
    const nodes = Object.fromEntries(onPage.map((n) => [n.id, describe(n, catalog)]));
    const absent = widgets.filter(([, def]) => !def.sides).flatMap(([type, def]) => variants(type, def).filter((v) => !onPage.some((n) => n.type === type && (!v.prop || n.props[v.prop] === v.value))).map((v) => [`new ${v.key}`, `Not on the screen yet. ${v.text}`]));
    (out.intent as { criteria: Record<string, string> }).criteria.place = "Put one widget next to, above, below, before or after another widget, or let two of them trade places";
    out.mover = {
      type: "choice",
      instructions: relation === "swap" ? "They want two widgets to trade places. Which one do they name first?" : "They want to place one widget by another one. Which widget should move, or be added there?",
      criteria: { ...nodes, ...(relation !== "swap" && Object.fromEntries(absent)), "(that)": 'They point without saying which: "this", "that one", "it"', "(none)": "They don't say, or it isn't here" },
    };
    out.near = { type: "choice", instructions: relation === "swap" ? "They want two widgets to trade places. Which one do they name second?" : `Which widget should it go ${RELATIONS[relation][1]}?`, criteria: { ...nodes, "(none)": "They don't say, or it isn't here" } };
  }
  const found = numbers(text);
  for (const [type, def] of widgets) {
    const listed = variants(type, def)[1]?.prop;
    for (const [prop, spec] of choosable(def)) {
      if (prop === listed) continue;
      const values = range(spec) ? [...new Set(found)].filter((n) => n >= spec.min && n <= spec.max) : spec;
      if (!values.length) continue;
      out[`${type}.${prop}`] = {
        type: "choice",
        instructions: `For the ${titled(type, def)}, which ${words(prop)} do they ask for?`,
        criteria: {
          ...Object.fromEntries(values.map((v) => [String(v), meaning(def, prop, v) ?? words(String(v))])),
          "(unsaid)": `They don't say which ${words(prop)}`,
          ...(!range(spec) && typeof spec[0] === "string" && { "(other)": `They ask for a ${words(prop)} that isn't in this list` }),
        },
      };
    }
  }
  return out;
}

/* ---------- answers ---------- */

/** How close a second widget has to come before it's a question of which one they mean. */
const TIE = 0.75;

/** How much of the doubt goes to an action that the words name. */
const HEED = 0.7;

/** How likely a widget has to answer the question: below `offer` nothing is shown, below `sure` it is only offered. From `clear` on, it is a request to see it. */
const HELPS = { offer: 0.2, sure: 0.3, clear: 0.7 };

/** How much "(absent)" counts against a widget that is there. */
const ABSENT = 0.7;

const chance = (a: Answer | undefined, option: string) => (a?.type === "choice" && Object.hasOwn(a.probabilities, option) ? a.probabilities[option]! : 0);

/** The values a request asks for on one widget, and how sure that is. Null if it asks for one the user can't have. */
function values(type: string, def: WidgetDef, answers: Record<string, Answer>): { props: Record<string, Value>; p: number } | null {
  const props: Record<string, Value> = {}, all = variants(type, def), sum = all.reduce((s, v) => s + chance(answers.widget, v.key), 0);
  let p = 1;
  const top = all.reduce((a, b) => (chance(answers.widget, b.key) > chance(answers.widget, a.key) ? b : a));
  if (top.prop && sum) {
    // How sure the value is, given the widget. A shaky value matters, because it is often what they asked for.
    if (chance(answers.widget, top.key) / sum >= 0.5) props[top.prop] = top.value!;
    else p *= 0.7;
  }
  for (const [prop, spec] of choosable(def)) {
    const a = answers[`${type}.${prop}`];
    if (a?.type !== "choice") continue;
    const sure = chance(a, a.choice);
    if (a.choice === "(other)" && sure >= 0.6) return null;
    if (a.choice === "(unsaid)" || a.choice === "(other)") continue;
    if (sure < 0.5) { p *= 0.8; continue; } // leave a shaky detail out, and be a little less sure of the whole
    props[prop] = range(spec) ? Number(a.choice) : spec.find((v) => String(v) === a.choice)!;
  }
  return { props, p };
}

/** Adds a widget with these values, or changes the one that is there. */
function show(type: string, props: Record<string, Value>, { text, catalog, tree, place }: Request, target: Answer | undefined): Op[] {
  const def = catalog.widgets[type]!, subject = Object.keys(props).filter((p) => typeof props[p] === "string");
  const same = tree.nodes.filter((n) => n.type === type), there = same.find((n) => subject.every((p) => n.props[p] === props[p])) ?? same.find((n) => chance(target, n.id) >= 0.6);
  if (there) return Object.entries(props).filter(([p, v]) => there.props[p] !== v).map(([prop, value]) => ({ op: "set", id: there.id, prop, value }));
  const stem = [type, ...subject.map((p) => String(props[p]))].map(words).join(" ").replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 26) || "widget";
  let id = stem;
  for (let n = 2; id === "start" || tree.nodes.some((x) => x.id === id); n++) id = `${stem}-${n}`;
  const size = arriving(text, def.sizes);
  return [{ op: "insert", id, type, ...(size && { size }), ...(Object.keys(props).length && { props }), ...(place === "start" && { after: "start" }) }];
}

/** "a huge map", "make it really big": how something new should arrive. "one big number" only says what it is. */
const LARGE = /\b(?:huge|massive|enormous|giant|(?:really|very|super|extra|nice(?: and)?|as) (?:big|large)|(?:a|the|my|make (?:it|that|them)) (?:big|large))\b(?! (?:number|figure|total|one|orders?|spend|cust|sale|deal))/i;
const TINY = /\b(?:a|make (?:it|that|them)|really|very|nice(?: and)?) (?:small|tiny)\b(?! (?:number|figure|orders?|one))/i;
const arriving = (text: string, sizes: readonly Size[]): Size | undefined => { const order = (["s", "m", "l"] as const).filter((x) => sizes.includes(x)); return LARGE.test(text) ? order.at(-1) : TINY.test(text) ? order[0] : undefined; };

/** Words that are about size, even if the model hears "expand the orders tile" as wanting to see it. */
const GROW = /\b(expand|enlarge|widen|stretch|grow|bigger|larger|wider|maximi[sz]e|blow up|full[- ]?(width|size|row|screen)|(whole|entire|full) (row|width))\b/i;
const SHRINK = /\b(half (the|its) size|half as (big|large|wide)|shrink|smaller|narrower|narrow|minimi[sz]e|collapse|compress)\b/i;
/** A size they name outright, among those the widget has: "full width" is the largest, "half" is medium. */
function sizeNamed(text: string, sizes: readonly Size[], now: Size): Size | undefined {
  const size = sizeSaid(text, sizes);
  // "it takes up half my screen, make it smaller" doesn't ask for half.
  return size && DOWN.test(text) && "sml".indexOf(size) >= "sml".indexOf(now) ? undefined : size;
}
const DOWN = /\b(down|half (the|its) size|half as (big|large|wide)|smaller|shrink|narrower|less|too (big|wide|large|much)|tak(es|e|ing) up (too|so|half|most|all))\b/i;
function sizeSaid(text: string, sizes: readonly Size[]): Size | undefined {
  if (/\b(full|whole|entire|all the way|across|maximum|max|maximi[sz]e|(big|wide|large) as|biggest|largest|widest)\b/i.test(text)) return sizes.at(-1);
  if (/\b(small|narrow|tiny) as|\b(smallest|narrowest|minimum|minimi[sz]e|quarter)\b/i.test(text)) return sizes[0];
  return /\bhalf\b/i.test(text) && sizes.includes("m") ? "m" : undefined;
}

function moveOps(move: Move, node: Node, { catalog, tree, text }: Request): Op[] {
  if (move === "remove") return [{ op: "remove", id: node.id }];
  if (node.side && (move === "first" || move === "last")) {
    const side = move === "first" ? "top" : "bottom"; // a side widget has no place among the others
    return node.side !== side && catalog.widgets[node.type]!.sides?.includes(side) ? [{ op: "dock", id: node.id, side }] : [];
  }
  const nodes = tree.nodes.filter((n) => !n.side);
  if (move === "first") return nodes[0]?.id === node.id ? [] : [{ op: "move", id: node.id, after: "start" }];
  if (move === "last") return nodes.at(-1)?.id === node.id ? [] : [{ op: "move", id: node.id }];
  const order = ["s", "m", "l"] as const, sizes = order.filter((s) => catalog.widgets[node.type]!.sizes.includes(s)), to = sizeNamed(text, sizes, node.size) ?? (move === "bigger" && LARGE.test(text) ? sizes.at(-1) : undefined) ?? sizes[sizes.indexOf(node.size) + (move === "bigger" ? 1 : -1)];
  return to && to !== node.size ? [{ op: "resize", id: node.id, size: to }] : [];
}

/** "it", "that one", but not "this week". */
const POINTS = /\b(it|that|those|these|them|this(?! (week|month|year|quarter|morning)))\b/i;

const plainly = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** What they typed, in plain words, without the names of widgets: "low stock" isn't the page called Stock. */
function pageWords(request: Request): string {
  const names = pagesOf(request).map((p) => plainly(p.name));
  let said = ` ${plainly(request.text)} `;
  for (const [type, def] of Object.entries(request.catalog.widgets)) if (!names.includes(plainly(titled(type, def)))) said = said.replaceAll(` ${plainly(titled(type, def))} `, " | ");
  return said;
}

/** The pages they call by name. A name is exact, so this beats a model's guess. */
function calledPages(request: Request): PageInfo[] {
  const said = pageWords(request);
  return pagesOf(request).filter((p) => said.includes(` ${plainly(p.name)} `));
}

/** Fixes typos in the names of pages. A name is exact, so a slip in it would turn something clear into a guess. */
function spelled<R extends Request>(request: R): R {
  const pages = pagesOf(request);
  if (!pages.length) return request;
  const { widgets, settings = {} } = request.catalog, known = new Set(plainly([...Object.entries(widgets).flatMap(([type, def]) => [titled(type, def), shows(type, def)]), ...Object.values(settings).flatMap((x) => x.values.map(String)), ...pages.flatMap((x) => [x.name, x.about ?? ""])].join(" ")).split(" "));
  return { ...request, text: respell(request.text, pages.map((x) => x.name), (word) => known.has(word)) };
}

/** What people call the thing in the sidebar that opens a page. */
const PILL = "(?:(?:menu|nav|navigation|sidebar|side bar) )?(?:pill|tab|button|link|chip|shortcut|icon|menu item|nav item|sidebar item|menu entry|entry)s?";
const HIDE = /\b(hide|remove|delete|drop|get rid of|take (away|out|off)|lose|ditch|kill|disable|turn off|unpin|(dont|don t|do not) (want|need)|no more|close)\b/;
const OPEN = /\b(open|click|press|tap|go to|hit|select|take me to)\b/;
const ADD = /\b(add|show|give me|enable|turn on|bring( back)?|create|want|need|pin|put|include|get)\b/;
const FILLER = /\b(as well|too|the|a|an|my|our|me|i|we|please|pls|plz|can|could|would|you|just|now|also|again|anymore|any more|and|for|to|from|of|in|on|out|away|off|back|sidebar|side bar|menu|navigation|all|every|both|page|pages|like|im|i m|with|it|at)\b/g;

/**
 * Requests that leave nothing to guess: a page, a pill, a widget or a setting by its own name, and what to do with
 * it. No model needed. Anything more in the sentence, and it is the model's turn.
 */
const exact = (request: Request): Outcome | null => exactScreen(request) ?? exactPage(request) ?? exactSetting(request) ?? exactWidget(request);
/** The same for the parts of a longer request. "the map" is only clear next to others like it: in "hide the reviews and the map" it isn't. */
function exactParts(request: Request, parts: readonly string[]): (Outcome | null)[] {
  const all = parts.map((text) => exact({ ...request, text })), bare = (i: number) => !VERB.test(parts[i]!);
  const list = all.every((o, i) => o && !("go" in o) && (!bare(i) || !("ops" in o) || o.ops.every((op) => op.op !== "remove"))) && parts.every((text, i) => bare(i) || (i === 0 && ADD.test(text)));
  return all.map((o, i) => (bare(i) && !list ? null : o));
}

const FIRST = /\b((to|at|on) (the )?(very )?top|first|up top)\b/, LAST = /\b((to|at) (the )?(very )?(bottom|end)|last)\b/;
const THING = /\b(widgets?|tiles?|cards?|panels?|box|section|block|here|some|see|make|move|let|have|bring|is|are|should|be|go|goes|there)\b/g;
const LOOKS = /\b(make|it|everything|switch|change|turn|set|use|go|mode|theme|colou?rs?|style|look|last|past|previous|show|only|on|period|for|over|screen|dashboard)\b/g;
/** "channels can go" isn't a wish to see them. */
const GONE = /\b(away|off|out|gone|go|goes|anymore|any more|not|no|without)\b/;
const spare = (said: string, ...used: RegExp[]) => used.reduce((left, words) => left.replace(words, " "), said).replace(FILLER, " ").trim();
const barred = ({ catalog }: Request) => catalog.page !== undefined && catalog.pages?.[catalog.page]?.malleable === false;

/** "make it dark", "last 90 days" */
function exactSetting({ text, catalog, tree }: Request): Outcome | null {
  const said = ` ${plainly(text)} `, named = Object.entries(catalog.settings ?? {}).flatMap(([name, { values }]) => values.filter((v) => said.includes(` ${plainly(String(v))} `)).map((value) => ({ name, value }))), [one] = named;
  if (!one || named.length > 1 || spare(said.replace(` ${plainly(String(one.value))} `, "  "), LOOKS)) return null;
  const label = `Set ${words(one.name)} to ${words(String(one.value))}`;
  return tree.settings?.[one.name] === one.value ? { kind: "same", label } : { kind: "do", label, ops: [{ op: "setting", ...one }], p: 1 };
}

/** "low stock", "hide the world map", "put reviews first" */
function exactWidget(request: Request): Outcome | null {
  const { text, catalog, tree, place } = request, said = ` ${plainly(offPage(text))} `;
  if (barred(request) || NAV.test(said) || calledPages(request).length) return null;
  const named = Object.entries(catalog.widgets).filter(([type, def]) => !def.sides && said.includes(` ${plainly(titled(type, def))} `)), [one] = named;
  if (!one || named.length > 1) return null;
  // "orders" may be a widget, and also what other widgets can show. Then it isn't exact.
  if (Object.values(catalog.widgets).some((def) => choosable(def).some(([, spec]) => !range(spec) && spec.some((v) => plainly(String(v)) === plainly(titled(...one)))))) return null;
  const [type, def] = one, rest = said.replace(` ${plainly(titled(type, def))} `, "  "), left = (...used: RegExp[]) => spare(rest, ...used, THING), there = tree.nodes.filter((n) => n.type === type);
  const move: Move | null | undefined = HIDE.test(rest) && !left(HIDE) ? "remove" : GROW.test(rest) && !left(GROW) ? "bigger" : SHRINK.test(rest) && !left(SHRINK) ? "smaller" : FIRST.test(rest) && !left(FIRST, ADD) ? "first" : LAST.test(rest) && !left(LAST, ADD) ? "last" : GONE.test(rest) || left(ADD) ? undefined : null;
  if (move === undefined) return null;
  const label = (what: string) => `${what} ${name(type, move ? there[0]!.props : {}, def)}`;
  if (move === null) {
    const ops = there.length ? [] : show(type, {}, { ...request, ...(place && { place }) }, undefined);
    return ops.length ? { kind: "do", label: label("Show"), ops, p: 1 } : { kind: "same", label: label("Show") };
  }
  if (!there.length && move === "remove") return { kind: "cant", reason: "absent" };
  if (there.length !== 1) return null; // which one? Or add it first? Not for here.
  const ops = moveOps(move, there[0]!, request);
  return ops.length ? { kind: "do", label: label(MOVES[move][1]), ops, p: 1 } : { kind: "same", label: label(MOVES[move][1]) };
}

/** "go to orders" can only be the page. "open orders" may be a list of them. */
const GO = /^(?:please |can you |could you )?(?:(?:go|goto|jump|switch|move)(?: back| over)?(?: to)?|(?:take|get|bring) me(?: back| over)? to|(?:lets |let s )?(?:go )?back to) (?:the |my |our )?(.+?)(?: page)?(?: (?:please|pls|plz))?$/;
/** "undo that", "put it back how it was". Exact, because nothing is more annoying than an undo that asks what you mean. */
const WAS = "(?:how|the way|like|as|what) (?:it|that|this|they|things|everything|the (?:page|screen|dashboard)) (?:was|were|used to be|looked|had been)";
const THAT = "(?:that|this|it|(?:the |my |that )?(?:last|previous) (?:one|thing|change|bit|step|request|edit)|what (?:i|you) just did)";
const UNDO = new RegExp(`^(?:${[
  `(?:how do i |i (?:want|need) to |let me )?(?:un ?do|revert|reverse|cancel|scratch|forget|roll back|take back|never ?mind)(?: ${THAT})?(?: back)?`,
  `(?:never ?mind|ctrl z|control z|cmd z|step back|(?:i )?(?:just )?changed my mind)`,
  `(?:roll|take|turn|switch) ${THAT} back`,
  `(?:go|step|take me) back(?: (?:one|a|1)(?: (?:step|change))?)?`,
  `(?:put|change|bring|set|turn|switch|have|get|restore|return|reset|go)(?: (?:it|that|this|everything|things|them|those))?(?: back)?(?: to)? ${WAS}(?: .*)?`,
  `(?:put|change|bring|set|turn|switch) (?:it|that|this|everything|things|them|those) back(?: again)?`,
  `back to ${WAS}(?: .*)?`,
  `(?:get|bring|give me|have|restore|put)(?: me)?(?: back)? what (?:i|you|we) (?:just )?(?:had|did|removed|deleted|hid|took (?:away|off|out)|changed|got rid of)(?: back)?`,
  `(?:(?:go|revert|roll|switch|take me|get) )?(?:back )?(?:to )?(?:the |my )?(?:previous|last|old|earlier) (?:version|state|layout)(?: back)?`,
  `(?:go |revert |back )+to the (?:version|one|state|layout) before(?: (?:that|this|it))?`,
  `i ?(?:didn t|didnt|did not) (?:mean|want)(?: to do)? (?:that|to|it)(?: to happen)?`,
  `i (?:liked|preferred|prefer|like) (?:it|that|this|the old one)(?: (?:more|better))? (?:before|${WAS})(?: (?:you|i) (?:did|changed) (?:that|it))?`,
  `(?:it|that|this) (?:was|looked) (?:better|nicer|fine|good|ok|okay) (?:before|${WAS})(?: (?:that|this))?`,
  `(?:that|this|it|you)(?: s| just|s)? (?:was |made |is )?(?:a mistake|wrong|worse|it worse|not what i (?:wanted|meant|asked(?: for)?))(?: at all)?`,
].join("|")})$`);
const OOPS = /^(?:(?:oops|whoops|oh|no|nope|wait|sorry|ah|argh|damn|hm+|hang on|hold on|actually|ok|okay|please|pls|and|so|can you|could you|can i|could i|would you|just|nah|my bad|wrong one|not that|mistake)(?: |$))*|(?: (?:please|pls|plz|sorry|again|thanks|my bad|quick|now|would you|will you|for me))*$/g;
/** "take everything off" */
const EMPTY = /^(?:(?:clear|wipe|empty|reset|erase|delete|remove|hide|scrap|bin|trash|clean)(?: out| off| up)? (?:it all|(?:all of )?(?:the |this |my )?(?:whole |entire )?(?:page|screen|dashboard|board|lot|thing)|all(?: of)? (?:it|this|that|the (?:widgets|tiles|cards|boxes|panels))|everything)(?: (?:off|away|out|here|on (?:here|the page|this page|the screen)|from (?:here|the page|the screen)))*|(?:take|get|throw|clear) (?:everything|it all|all of it|all of this|the lot) (?:off|away|out|down)(?: (?:the|this) (?:page|screen))?|get rid of (?:everything|it all|all of it|all of this|the lot)|(?:start|begin) (?:over|again|from scratch|from zero|fresh)|(?:i want (?:a|an) )?(?:blank|empty|clean) (?:page|screen|slate|canvas))$/;

const BLANK = /\b(?:want|need|give me|just|back to|start (?:with|from)|nothing but) (?:\w+ ){0,3}?(?:blank|empty) (?:page|screen|slate|canvas|dashboard)\b/;

/** Taking back the last change, or emptying the page. */
function exactScreen({ text, tree, catalog }: Request): Outcome | null {
  const parts = text.split(/[.,;!?\n]+/).map((t) => plainly(t).replace(OOPS, "").trim()).filter(Boolean), label = (k: Screen) => SCREEN[k][1];
  if (!parts.length) return null;
  // "pressed enter too early, reverse that"
  if (parts.some((t) => UNDO.test(t)) && parts.every((t) => UNDO.test(t) || !(complete(t) || NAV.test(t)))) return { kind: "do", label: label("undo"), ops: [], undo: true, p: 1 };
  if (!(parts.every((t) => EMPTY.test(t)) || (parts.some((t) => BLANK.test(t)) && parts.every((t) => BLANK.test(t) || !complete(t)))) || barred({ text, tree, catalog })) return null;
  const ops: Op[] = tree.nodes.filter((n) => !n.side).map((n) => ({ op: "remove", id: n.id }));
  return ops.length ? { kind: "do", label: label("clear"), ops, p: 1 } : { kind: "same", label: label("clear") };
}

const SEE = /^(?:please )?(?:open|go to|take me to|show(?: me)?|see) (?:the |my |our )?(.+?)(?: page)?(?: (?:please|pls))?$/;
/** Whether a page's name is also something a widget shows. "show orders" may then be about the widget. */
function shownToo({ catalog }: Request, page: PageInfo): boolean {
  const name = ` ${plainly(page.name).replace(/s$/, "")}`;
  return Object.entries(catalog.widgets).some(([type, def]) => !def.sides && [titled(type, def), def.about, ...choosable(def).flatMap(([, spec]) => (range(spec) ? [] : spec.map((v) => words(String(v))))), ...Object.values(def.meanings ?? {}).flatMap((m) => Object.values(m))].some((text) => ` ${plainly(text)}`.includes(name)));
}

function exactPage(request: Request): Outcome | null {
  const pages = pagesOf(request), said = pageWords(request).trim(), named = calledPages(request);
  if (!pages.length) return null;
  const bare = said.replace(/^(the|my) /, "").replace(/ (please|pls)$/, "").replace(/ (page|tab)$/, ""), page = pages.find((p) => plainly(p.name) === bare);
  if (page && page.id !== request.catalog.page) return { kind: "do", label: `Open ${page.name}`, ops: opening(page), go: page.id, p: 1 };
  const to = GO.exec(said)?.[1], wanted = to ?? SEE.exec(said)?.[1], seen = pages.find((p) => plainly(p.name) === wanted);
  if (seen && (to !== undefined || !shownToo(request, seen))) return seen.id === request.catalog.page ? { kind: "same", label: `Open ${seen.name}` } : { kind: "do", label: `Open ${seen.name}`, ops: opening(seen), go: seen.id, p: 1 };

  const names = named.map((p) => plainly(p.name)).join("|"), all = /\b(all|every)\b/.test(said) || /\bthe (pills|tabs|chips)$/.test(said);
  const phrase = new RegExp(names ? `\\b(?:${names})(?: (?:and|the|page|${names}))* ${PILL}\\b|\\b${PILL} (?:for|to|of|called|named|that says) (?:the |my )?(?:${names})\\b(?: (?:and|the|${names}))*` : `\\b(?:pill|tab|chip)s?\\b`);
  if (!phrase.test(said) || (!names && !all) || /\b(don t|dont|do not|never) (hide|remove|delete|drop|open|add)\b/.test(said)) return null;
  const does = HIDE.test(said) ? "unpin" : OPEN.test(said) ? "go" : ADD.test(said) ? "pin" : null;
  if (!does || said.replace(phrase, " ").replace(HIDE, " ").replace(OPEN, " ").replace(ADD, " ").replace(FILLER, " ").trim()) return null;

  const meant = named.length ? named : pages, [first] = meant;
  if (does === "go") return meant.length > 1 || !first ? null : first.id === request.catalog.page ? { kind: "same", label: `Open ${first.name}` } : { kind: "do", label: `Open ${first.name}`, ops: opening(first), go: first.id, p: 1 };
  const change = meant.filter((p) => p.pinned !== (does === "pin"));
  if (!change.length) return { kind: "same", label: pillLabel(does, meant) };
  const able = change.filter((p) => p.movable);
  return able.length ? { kind: "do", label: pillLabel(does, able), ops: able.map((p) => ({ op: does, page: p.id })), p: 1 } : { kind: "cant", reason: "locked" };
}
const pillLabel = (op: "pin" | "unpin", pages: readonly PageInfo[]) => `${op === "pin" ? "Add" : "Take"} ${pages.map((p) => p.name).join(", ").replace(/, ([^,]*)$/, " and $1")} ${op === "pin" ? "to" : "out of"} the sidebar`;

/** "remove all the tabs". Not "my sister does all the orders, so that page can go". */
const ALL_PAGES = /\b(?:all|every)(?: \w+){0,2} (?:pages?|tabs?|pills?|chips?|links?|buttons?|items?|shortcuts?|entries|menu|of (?:them|it))\b|\b(?:them|it) all\b|\beverything\b/i;

const SPAN: Record<Size, number> = { s: 3, m: 6, l: 12 };

/** Where each widget lands on the 12 columns, just as a browser places them: each in the first gap that fits. */
function cellsOf(nodes: readonly { size: Size }[]): { row: number; col: number }[] {
  const rows: boolean[][] = [];
  return nodes.map(({ size }) => {
    for (let row = 0; ; row++) {
      const taken = (rows[row] ??= Array(12).fill(false));
      for (let col = 0; col + SPAN[size] <= 12; col++) {
        if (taken.slice(col, col + SPAN[size]).includes(true)) continue;
        taken.fill(true, col, col + SPAN[size]);
        return { row, col };
      }
    }
  });
}

/** The page with one widget beside, above or below another one, with as little change to the rest as possible. Null if there is no way. */
function placedBy(rest: readonly Node[], node: Node, near: Node, relation: Exclude<Relation, "swap">, now: readonly Node[]): Node[] | null {
  const before = new Map(cellsOf(now).map((cell, i) => [now[i]!, cell])), others = rest.filter((n) => n !== near);
  /** How far this is from what they asked for, or Infinity if it isn't that at all. */
  const cost = (way: readonly Node[]) => {
    const cells = cellsOf(way), a = cells[way.indexOf(node)]!, b = cells[way.indexOf(near)]!, wide = SPAN[node.size], other = SPAN[near.size];
    const right = a.row === b.row && a.col === b.col + other, left = a.row === b.row && a.col + wide === b.col, apart = relation === "above" ? b.row - a.row : a.row - b.row;
    if (relation === "before" ? !left : relation === "next" ? !left && !right : apart < 1) return Infinity;
    const off = relation === "next" ? (left ? 0.5 : 0) : relation === "before" ? 0 : (apart - 1) * 2 + (a.col < b.col + other && b.col < a.col + wide ? 0 : 1);
    return off + way.reduce((s, n, i) => { const was = before.get(n); return s + (n !== node && was && (was.row !== cells[i]!.row || was.col !== cells[i]!.col) ? 1 : 0); }, 0);
  };
  const best = (ways: Node[][]) => ways.map((way) => ({ way, cost: cost(way) })).reduce((a, b) => (b.cost < a.cost ? b : a));
  const alone = best([...rest, null].map((_, i) => rest.toSpliced(i, 0, node)));
  if (alone.cost < Infinity) return alone.way;
  // If moving one isn't enough, the other one moves too.
  const both = best([...others, null].flatMap((_, i) => { const some = others.toSpliced(i, 0, near); return [...some, null].map((_, k) => some.toSpliced(k, 0, node)); }));
  if (both.cost < Infinity) return both.way;
  // Or a third one fills the row between them.
  const [first, second] = relation === "above" ? [node, near] : [near, node], third = others.map((n) => [first, n, ...others.filter((x) => x !== n), second]);
  const filled = third.length ? best(third) : both;
  return filled.cost < Infinity ? filled.way : null;
}

/** The fewest steps from one order to another: which id goes after which. */
function steps(now: readonly string[], order: readonly string[]): { id: string; after: string }[] {
  const at = [...now], out: { id: string; after: string }[] = [];
  order.forEach((id, i) => {
    if (at[i] === id) return;
    // If this one belongs here because the one in its place moves further on, move that one instead.
    const was = at.indexOf(id), instead = at[i]!, next = order.indexOf(instead);
    if (was === i + 1 && next > i + 1 && was >= 0) {
      at.splice(i, 1);
      const before = order.slice(0, next).findLast((x) => at.includes(x))!;
      at.splice(at.indexOf(before) + 1, 0, instead);
      out.push({ id: instead, after: before });
      return;
    }
    if (was >= 0) at.splice(was, 1);
    at.splice(i, 0, id);
    out.push({ id, after: i ? order[i - 1]! : "start" });
  });
  return out;
}

/** "put revenue next to the orders chart", "swap the map and the reviews". */
function placings(request: Request, answers: Record<string, Answer>, relation: Relation, that: readonly Node[], intent: number): (Suggestion & { type: string; full?: true })[] {
  const { catalog, tree } = request, nodes = tree.nodes.filter((n) => !n.side), out: ReturnType<typeof placings> = [], [, words] = RELATIONS[relation];
  const titleOf = (n: Pick<Node, "type" | "props">) => name(n.type, n.props, catalog.widgets[n.type]!);
  const ids = (list: readonly Node[]) => list.map((n) => n.id), moves = (order: readonly string[], now: readonly string[]) => steps(now, order).map((step): Op => ({ op: "move", ...step }));
  /** What a widget is about, such as "metric=revenue": a number and a chart of it are the same to the user. */
  const about = (type: string, props: Record<string, Value>) => { const prop = variants(type, catalog.widgets[type]!)[1]?.prop; return prop && props[prop] !== undefined ? `${prop}=${props[prop]}` : undefined; };
  const added = Object.entries(catalog.widgets).flatMap(([type, def]) => variants(type, def).map((v) => ({ type, props: (v.prop ? { [v.prop]: v.value! } : {}) as Record<string, Value>, p: chance(answers.mover, `new ${v.key}`) }))).filter((v) => v.p > 0);
  const twin = (v: (typeof added)[number], n: Node) => { const subject = about(v.type, v.props); return subject !== undefined && subject === about(n.type, n.props); };

  for (const near of nodes) {
    const stays = chance(answers.near, near.id);
    if (stays < 0.02) continue;
    // Neither can be both, so what is left counts in full.
    const left = 1 - chance(answers.mover, near.id), at = (move: number, other: number) => (move / left) * (stays / (1 - other)) * intent;
    for (const node of nodes) {
      if (node === near) continue;
      const own = chance(answers.mover, node.id) + (that.includes(node) ? chance(answers.mover, "(that)") : 0) + added.filter((v) => twin(v, node)).reduce((s, v) => s + v.p, 0);
      const p = own < 0.02 ? 0 : Math.min(at(own, chance(answers.near, node.id)), intent);
      if (p < 0.02) continue;
      const order = relation === "swap" ? nodes.map((n) => (n === node ? near : n === near ? node : n)) : placedBy(nodes.filter((n) => n !== node), node, near, relation, nodes);
      out.push({ label: relation === "swap" ? `Swap ${titleOf(node)} and ${titleOf(near)}` : `Move ${titleOf(node)} ${words} ${titleOf(near)}`, ops: order ? moves(ids(order), ids(nodes)) : [], p, type: node.type, ...(!order && { full: true as const }) });
    }
    if (relation === "swap") continue;
    for (const v of added) {
      // Of a number and a chart of the same thing, the likelier one speaks for both.
      const same = added.filter((x) => x === v || (about(v.type, v.props) !== undefined && about(x.type, x.props) === about(v.type, v.props)));
      if (nodes.some((n) => n !== near && twin(v, n)) || same.some((x) => x.p > v.p)) continue;
      const p = Math.min(at(same.reduce((s, x) => s + x.p, 0), 0), intent), def = catalog.widgets[v.type]!, [add] = p >= 0.02 ? show(v.type, v.props, { ...request, place: "end" }, undefined) : [];
      if (add?.op !== "insert") continue;
      const node: Node = { id: add.id, type: v.type, size: def.sizes[0]!, props: v.props }, order = ids(placedBy(nodes, node, near, relation, nodes) ?? nodes.toSpliced(nodes.indexOf(near) + (relation === "above" || relation === "before" ? 0 : 1), 0, node)), i = order.indexOf(add.id), after = i ? order[i - 1]! : "start";
      // The new one goes in first. If the other one has to come along, it follows.
      out.push({ label: `Show ${name(v.type, v.props, def)} ${words} ${titleOf(near)}`, ops: [{ ...add, after }, ...moves(order, ids(nodes).toSpliced(ids(nodes).indexOf(after) + 1, 0, add.id))], p, type: v.type });
    }
  }
  if (relation !== "swap") return out;
  // Swapping goes both ways, so both answers mean the same.
  const pairs = new Map<string, (typeof out)[number]>();
  for (const o of out) { const key = JSON.stringify(o.ops), same = pairs.get(key); if (same) same.p = Math.min(same.p + o.p, intent); else pairs.set(key, o); }
  return [...pairs.values()];
}

/** "put stock first in my sidebar", "orders below marketing", "swap them": every place a pill could go. */
function reorder(request: Request, answers: Record<string, Answer>, called: string[], sidebar: number): Suggestion[] {
  const pair = called.length === 2;
  const pages = pillsOf(pagesOf(request)), now = request.tree.pills ?? [], out: Suggestion[] = [], title = (id: string) => pages.find((p) => p.id === id)!.name;
  const pins = (order: string[]): Op[] => steps(now, order).map(({ id, after }) => ({ op: "pin", page: id, after }));
  const add = (label: string, order: string[], p: number) => { if (p >= 0.02) out.push({ label, ops: pins(order), p }); };
  // "Today as the very last tab": one page and one end, in so many words.
  const said = plainly(request.text), top = /\b(?:first|top)\b/.test(said), bottom = /\b(?:last|bottom|end)\b/.test(said);
  const end = called.length === 1 && top !== bottom && (BY_ALL.test(said) || !/\b(?:above|below|under|before|after|over|swap|switch|to last|second)\b/.test(said)) ? (top ? "first" : "last") : undefined;
  const spot = (name: string) => (end ? (name === end ? Math.max(0.9, chance(answers.spot, name)) : 0) : chance(answers.spot, name)), order = chance(answers.intent, "order");
  // "orders below stock" names two pages and a place, whatever else it sounds like.
  const place = pair ? (["order", "first", "last", "go"] as const).reduce((s, m) => s + chance(answers.intent, m), 0) : order;
  // "stock at the top of the sidebar" may sound like moving the whole sidebar.
  const ends = { first: called.length === 1 ? chance(answers.intent, "first") * sidebar : 0, last: called.length === 1 ? chance(answers.intent, "last") * sidebar : 0 };
  for (const { id } of pages) {
    // With two names, as in "orders below stock", the one that isn't the landmark is the one that moves.
    const sure = called.length === 1 ? (called[0] === id ? 0.95 : 0) : chance(answers.moved, id), next = (other: string) => (pair ? (called.includes(id) && called.includes(other) ? 0.95 : 0) : chance(answers.moved, id)), rest = now.filter((p) => p !== id);
    add(`Move ${title(id)} to the top of the sidebar`, [id, ...rest], (order * spot("first") + ends.first) * sure);
    add(`Move ${title(id)} to the end of the sidebar`, [...rest, id], (order * spot("last") + ends.last) * sure);
    for (const other of rest) {
      const at = rest.indexOf(other), swapped = now.map((p) => (p === id ? other : p === other ? id : p));
      add(`Move ${title(id)} above ${title(other)}`, rest.toSpliced(at, 0, id), place * spot(`above ${other}`) * next(other));
      add(`Move ${title(id)} below ${title(other)}`, rest.toSpliced(at + 1, 0, id), place * spot(`below ${other}`) * next(other));
      // Swapping goes both ways, so both answers mean the same.
      if (now.includes(id) && id < other) add(`Swap ${title(id)} and ${title(other)}`, swapped, order * (spot(`swap ${other}`) * next(other) + spot(`swap ${id}`) * (pair ? next(other) : chance(answers.moved, other))));
    }
  }
  add("Sort the sidebar by name", [...now].sort((a, b) => title(a).localeCompare(title(b))), order * spot("alphabet"));
  return out;
}

const SPACE = /\b(?:spac|room|breath|cramp|crowd|tight|squash|squish|squeez|dens|pack|gap|spread|clutter|air|close|apart|fit|undo|back|revert|mistake|blank|empt|clear|wip|everything|start|scratch)/i;

/** What should happen, with more weight on what is clear from elsewhere. The model spreads its odds thin over so many actions. */
function heeded(request: Request, { intent, target, helps, screen }: Record<string, Answer>, best: number, topic: number): Answer | undefined {
  if (intent?.type !== "choice") return intent;
  const { text } = request, placing = NAV.test(text) || relationIn(request) !== undefined, move = placing ? undefined : said(text);
  // What they say in so many words: "make the crew shifts bigger". Only for a widget that is there. "orders bigger" may also mean: show them, large.
  let to: string | undefined = move && chance(target, "(absent)") < 0.5 ? move : undefined;
  // The next two only settle what the model leaves open.
  const open = !move && !placing && Object.entries(intent.probabilities).every(([k, p]) => k === "show" || k === "screen" || p < 0.5);
  // "are refunds getting worse" sounds like asking for advice, but a widget here answers it.
  if (open && chance(intent, "screen") < 0.5 && helps?.type === "noul" && helps.noul >= HELPS.clear && topic >= 0.5 && sizeNamed(text, ["s", "m", "l"], "m") === undefined) to = "show";
  // "let it breathe": about no widget, and clear about the screen.
  else if (open && best < 0.35 && SPACE.test(text) && chance(intent, "show") < 0.5 && (Object.keys(SCREEN) as Screen[]).some((k) => chance(screen, k) >= 0.8)) to = "screen";
  if (!to) return intent;
  const lent = HEED * (1 - chance(intent, to) - (to === "screen" ? 0 : chance(intent, "screen")));
  return { ...intent, probabilities: Object.fromEntries(Object.entries({ [to]: 0, ...intent.probabilities }).map(([k, p]) => [k, k === to ? p + lent : k === "screen" ? p : p * (1 - HEED)])) };
}

/** Readings that come to the same change are one answer, not rivals: "the last seven days", for the page or for its chart. */
function together<O extends Suggestion>(options: O[]): O[] {
  const out = new Map<string, O>();
  for (const o of options.sort((a, b) => b.p - a.p)) {
    const key = o.ops.length ? JSON.stringify([o.ops, o.go]) : o.label, same = out.get(key);
    if (same) same.p = Math.min(1, same.p + o.p);
    else out.set(key, o);
  }
  return [...out.values()].sort((a, b) => b.p - a.p);
}
/** "Show orders. Show orders, open" says it twice. */
const labels = (all: readonly string[]): string => [...new Set(all)].filter((l, _, rest) => !rest.some((x) => x !== l && x.startsWith(`${l}, `))).join(". ");

/** Every reading of the answers, likeliest first, and how likely it is that nothing should happen. */
export function readings(request: Request & { /** The page that "it" means, in "add marketing and open it". */ it?: string }, answers: Record<string, Answer>): { options: (Suggestion & { type?: string; target?: string; props?: Record<string, Value>; stays?: true; full?: true; /** Nothing but showing it. */ shows?: true })[]; missing: number; absent: number; offTopic: number; /** The kind of widget they clearly name. */ named?: string } {
  const { catalog, tree, last = [] } = request, options: ReturnType<typeof readings>["options"] = [], { widget, target, screen } = answers;
  const asking = /^(show|see|display|give|what|how|where|who|when|which)\b/i.test(request.text.trim()), resizing = asking ? undefined : GROW.test(request.text) ? "bigger" : SHRINK.test(request.text) ? "smaller" : undefined;
  const missing = chance(widget, "missing"), raw = (type: string) => variants(type, catalog.widgets[type]!).reduce((s, v) => s + chance(widget, v.key), 0);
  // A sidebar draws votes from requests that never mention it. Those go to the other widgets.
  const unsaid = Object.entries(catalog.widgets).filter(([type, def]) => def.sides && !NAV.test(request.text) && !` ${plainly(request.text)} `.includes(` ${plainly(titled(type, def))} `)).map(([type]) => type), drawn = 0.9 * unsaid.reduce((s, type) => s + raw(type), 0);
  const likely = (type: string) => (unsaid.includes(type) ? raw(type) * 0.1 : drawn < 0.9 ? raw(type) / (1 - drawn) : raw(type)), best = Math.max(0, ...Object.keys(catalog.widgets).map(likely));
  // "refunds", as a number or as a chart: two votes for one thing.
  const votes = new Map<string, number>();
  for (const [type, def] of Object.entries(catalog.widgets)) for (const { key, value } of variants(type, def)) if (value !== undefined) votes.set(String(value), (votes.get(String(value)) ?? 0) + chance(widget, key));
  const intent = heeded(request, answers, best, Math.max(best, ...votes.values())), shows = chance(intent, "show") * (resizing ? 0.1 : 1), other = chance(intent, "other");
  const names = calledPages(request), called = (names.length === 1 ? names[0]!.id : undefined) ?? (request.it !== undefined && POINTS.test(request.text) ? request.it : !names.length && thisPage(request.text) && (["pin", "unpin", "order"] as const).reduce((s, k) => s + chance(intent, k), 0) >= 0.5 ? catalog.page : undefined);
  const sure = (id: string) => (called === undefined ? chance(answers.page, id) : called === id ? Math.max(0.9, chance(answers.page, id)) : 0), noPage = called === undefined && names.length < 2 && !ALL_PAGES.test(request.text) ? chance(answers.page, "(none)") : 0;
  // "whats failing" may not sound like a request, but a widget that clearly answers it says that it is one.
  // The same goes for "add reviews here", which sounds like adding a page but names none.
  const fits = Math.max(0, best - 0.5) * 2, lentOther = other < 0.7 ? other * fits : 0, lent = lentOther + (chance(intent, "go") + chance(intent, "pin")) * noPage * fits;
  // The page settings they name, and how sure that is.
  const page = Object.entries(catalog.settings ?? {}).flatMap(([name, { values }]) => values.map((value) => ({ name, value, v: chance(answers[`setting:${name}`], String(value)) }))).filter(({ v }) => v >= 0.02);
  const setting = ({ name, value }: (typeof page)[number]): Op[] => (tree.settings?.[name] === value ? [] : [{ op: "setting", name, value }]);
  /** Settings named along with something else, as in "sales for the last 90 days". */
  const clear = page.filter(({ v }) => v >= 0.6), also = clear.filter(({ v }) => v >= 0.8).flatMap(setting);
  /** "put reviews first" may sound like the order of pages. If it names no page or menu, it is about the widgets here. */
  const stray = names.length || called !== undefined || NAV.test(request.text) ? 0 : chance(intent, "order");
  /** "orders above revenue" isn't about the top of the page, once it is clear which two they mean. */
  const relation = answers.mover && relationIn(request), two = relation ? (1 - chance(answers.near, "(none)")) * (1 - chance(answers.mover, "(none)")) : 0;
  // "shrink the graph a bit" is about one thing, unless they say everything.
  const one = (resizing !== undefined || ["bigger", "smaller"].includes(said(request.text) ?? "")) && (best >= 0.35 || POINTS.test(request.text)) && !WIPES.test(request.text) && !/\b(?:page|screen|dashboard|layout|gaps?|things)\b/i.test(request.text.replace(/\b(?:hogging|filling|eating|takes? up|taking up) .*?(?:page|screen|dashboard)\b/i, ""));
  const wants = (move: Move) => chance(intent, move) * (move === "first" || move === "last" ? 1 - 0.9 * two : 1) + (move === resizing ? chance(intent, "show") - shows : 0) + (one && move === "smaller" ? 0.8 * chance(intent, "screen") * chance(screen, "compact") : 0) + (move === "first" || move === "last" ? stray * chance(answers.spot, move) : 0);
  let unlisted = 0;

  for (const [type, def] of Object.entries(catalog.widgets)) {
    let p = (shows + lent) * likely(type);
    if (p < 0.02) continue;
    const said = values(type, def, answers);
    if (!said) { unlisted += p; continue; }
    // If just this is on the screen already, "what they mean isn't on the screen" speaks against it.
    if (tree.nodes.some((n) => n.type === type && Object.entries(said.props).every(([k, v]) => typeof v !== "string" || n.props[k] === v))) p *= 1 - ABSENT * chance(target, "(absent)");
    options.push({ label: `Show ${name(type, said.props, def, true)}`, ops: [...show(type, said.props, request, target), ...also], p: p * said.p, type, props: said.props, shows: true });
  }
  // A number and a chart of the same thing are one answer, not a tie. The likelier one speaks for both.
  const subject = (o: (typeof options)[number]) => { const v = variants(o.type!, catalog.widgets[o.type!]!)[1]; return v?.prop && o.props?.[v.prop] !== undefined ? `${v.prop}=${o.props[v.prop]}` : undefined; };
  const shown = options.map((o) => ({ o, about: subject(o), p: o.p }));
  for (const { o, about } of shown) if (about) o.p = shown.reduce((s, x) => s + (x.about === about ? x.p : 0), 0) - shown.filter((x) => x.about === about && x.p > (shown.find((y) => y.o === o)?.p ?? 0)).length * 1e-6;
  const sets = (some: typeof page, v: number) => {
    // "the last 90 days" may sound like showing something. If no widget fits, it is about the page.
    // "how much do i owe the staff this month" asks for more than another month.
    const more = asking && answers.helps?.type === "noul" && answers.helps.noul < HELPS.offer && !/^(?:show|see|display|give)\b/i.test(request.text.trim());
    const p = v * (chance(intent, "screen") + (more ? 0 : shows * (1 - best)));
    if (p >= 0.02) options.push({ label: some.map((s) => `Set ${words(s.name)} to ${words(String(s.value))}`).join(". "), ops: some.flatMap(setting), p });
  };
  if (clear.length) sets(clear, Math.min(...clear.map(({ v }) => v))); // "dark, last 90 days" sets both
  for (const s of page) if (!clear.includes(s)) sets([s], s.v);
  // "put products first", with no products on the screen: add them there.
  // A sidebar is always there, so it draws requests about things that aren't: "put products first" on an empty page.
  // It is only meant if they say so, or if no other widget fits.
  const others = (node: Node) => Math.max(0, ...Object.keys(catalog.widgets).filter((type) => type !== node.type).map(likely));
  // "enlarge the busiest hours", which aren't here: the model then picks whatever looks most like them.
  const star = best >= 0.5 ? Object.keys(catalog.widgets).find((type) => likely(type) === best) : undefined, gone = star !== undefined && !tree.nodes.some((n) => n.type === star);
  const aimed = (node: Node) => chance(target, node.id) * (gone && !node.side && likely(node.type) < 0.75 * best ? 0.3 : 1) * (node.side && others(node) >= 0.4 && !` ${plainly(request.text)} `.includes(` ${plainly(titled(node.type, catalog.widgets[node.type]!))} `) ? 0.1 : 1);
  const onPage = tree.nodes.filter((n) => !n.side), away = onPage.length ? chance(target, "(absent)") + tree.nodes.reduce((s, n) => s + chance(target, n.id) - aimed(n), 0) : 1 - tree.nodes.reduce((s, n) => s + aimed(n), 0);
  for (const [type, def] of Object.entries(catalog.widgets))
    for (const [move, where] of [["first", "at the top"], ["last", "at the bottom"], ["bigger", "large"], ["smaller", "small"]] as const) {
      const p = wants(move) * away * likely(type), said = p >= 0.02 ? values(type, def, answers) : null, [add] = said ? show(type, said.props, { ...request, place: move === "last" ? "end" : request.place }, target) : [];
      if (!said || add?.op !== "insert") continue;
      const size = move === "bigger" ? def.sizes.at(-1) : move === "smaller" ? def.sizes[0] : undefined;
      options.push({ label: `Show ${name(type, said.props, def, true)} ${where}`, ops: [{ ...add, ...(move === "first" && { after: "start" }), ...(size && { size }) }, ...also], p: p * said.p, type, props: said.props });
    }
  // "that one": the last thing touched, or the only thing there is. Not if they name something: "hide the goal".
  const pointed = tree.nodes.filter((n) => last.includes(n.id)), that = pointed.length ? pointed : onPage.length === 1 ? onPage : [];
  if (relation) {
    // With two widgets named, it may sound like the top of the page, like showing something, or like the order of the pages.
    const both = 1 - chance(answers.near, "(none)"), sounds = (["first", "last", "bigger", "smaller"] as const).reduce((s, m) => s + chance(intent, m), 0) + (NAV.test(request.text) || names.length > 1 ? 0 : chance(intent, "order") + chance(intent, "pin")) + (asking ? 0 : chance(intent, "show"));
    options.push(...placings(request, answers, relation, that, chance(intent, "place") + sounds * both * 0.9));
  }
  // "make it really big" is about what they just added, not about a sidebar they don't mention.
  const beside = POINTS.test(request.text) && !NAV.test(request.text) && that.length === 1 && !that[0]!.side ? tree.nodes.filter((n) => n.side).reduce((s, n) => s + chance(target, n.id), 0) : 0;
  for (const node of tree.nodes) {
    const on = (beside && node.side ? 0 : aimed(node)) + (that.includes(node) ? beside : 0) + (that.includes(node) && (best < 0.5 || POINTS.test(request.text)) ? chance(target, "(that)") : 0), def = catalog.widgets[node.type]!;
    // "unpaid orders at the top" is a move and a filter. With two widgets of a kind, the value says which one, so leave it.
    const sole = chance(target, node.id) >= 0.5 && likely(node.type) >= 0.5 && tree.nodes.filter((n) => n.type === node.type).length === 1 ? values(node.type, def, answers)?.props : undefined;
    const filter = Object.entries(sole ?? {}).filter(([k, v]) => v !== "all" && node.props[k] !== v);
    const sized = sizeNamed(request.text, def.sizes, node.size) !== undefined;
    for (const move of Object.keys(MOVES) as Move[]) {
      if (sized && move === "smaller") continue; // "half width" ends up the same, bigger or smaller
      // "I don't need the orders tab" and "stock at the top of the sidebar" are about the pill, not the whole sidebar.
      const p = (wants(move) + (sized && move === "bigger" ? wants("smaller") : 0)) * on * (node.side && (((move === "first" || move === "last") && called !== undefined) || (move === "remove" && (called !== undefined || !(NAV.test(request.text) || that.includes(node) || ` ${plainly(request.text)} `.includes(` ${plainly(titled(node.type, def))} `))))) ? 0.1 : 1), sets = move === "remove" ? [] : filter;
      if (p < 0.02) continue;
      const ops: Op[] = [...sets.map(([prop, value]) => ({ op: "set" as const, id: node.id, prop, value })), ...moveOps(move, node, request), ...(move === "remove" ? [] : also)];
      // "half the row" can make a small one bigger, whichever way the model heard it.
      const resize = ops.find((op) => op.op === "resize"), done = resize ? ("sml".indexOf(resize.size) > "sml".indexOf(node.size) ? "bigger" : "smaller") : move;
      options.push({ label: `${MOVES[done][1]} ${name(node.type, { ...node.props, ...Object.fromEntries(sets) }, def)}`, ops, p, type: node.type, target: node.id });
    }
    // "make it a bar chart" sets a value on the widget they point at.
    if (that.includes(node)) {
      const p = shows * chance(target, "(that)"), said = p >= 0.02 ? values(node.type, def, answers) : null;
      if (said && Object.keys(said.props).length) options.push({ label: `Change ${name(node.type, { ...node.props, ...said.props }, def, true)}`, ops: Object.entries(said.props).filter(([k, v]) => node.props[k] !== v).map(([prop, value]) => ({ op: "set", id: node.id, prop, value })), p: p * said.p, type: node.type, target: node.id, props: said.props });
    }
  }
  for (const [k, [, label]] of Object.entries(SCREEN) as [Screen, readonly [string, string]][]) {
    // "make it compact" sounds like making one thing smaller. If it isn't about any one thing, it is about the screen.
    const loose = k === "compact" ? chance(intent, "smaller") * (away + (that.length ? 0 : chance(target, "(that)"))) : 0;
    const p = ((chance(intent, "screen") + loose) * chance(screen, k)) * ((k === "clear" && !WIPES.test(request.text)) || (one && (k === "compact" || k === "roomy")) ? 0.2 : 1);
    if (p < 0.02) continue;
    const ops: Op[] = k === "undo" ? [] : k === "clear" ? tree.nodes.filter((n) => !n.side).map((n) => ({ op: "remove", id: n.id })) : [{ op: "density", value: k === "compact" ? "compact" : "comfortable" }];
    options.push({ label, ops, p, ...(k === "undo" && { undo: true as const }) });
  }
  // "add orders and stock to my sidebar", or all of them
  const several = names.length ? names : ALL_PAGES.test(request.text) ? pagesOf(request) : [];
  for (const info of pagesOf(request)) {
    const { id, name: title, pinned, movable } = info;
    const go = chance(intent, "go") * sure(id), pin = chance(intent, "pin") * sure(id);
    const tab = called === id ? chance(intent, "remove") * tree.nodes.filter((n) => n.side).reduce((s, n) => s + chance(target, n.id), 0) : 0, unpin = (chance(intent, "unpin") + tab) * sure(id);
    // Already there? Then there is nothing to do, and the outcome is "same".
    if (go >= 0.02) options.push({ label: `Open ${title}`, ops: opening(info), p: go, ...(id !== catalog.page && { go: id }) });
    if (several.length > 1) continue; // then it is about all of those
    if (pin >= 0.02) options.push({ label: `Add ${title} to the sidebar`, ops: pinned ? [] : [{ op: "pin", page: id }], p: pin, ...(!pinned && !movable && { stays: true as const }) });
    if (unpin >= 0.02) options.push({ label: `Take ${title} out of the sidebar`, ops: pinned ? [{ op: "unpin", page: id }] : [], p: unpin, ...(pinned && !movable && { stays: true as const }) });
  }
  for (const op of ["pin", "unpin"] as const) {
    const p = chance(intent, op) * 0.95, change = several.filter((x) => x.movable && x.pinned !== (op === "pin"));
    if (several.length > 1 && p >= 0.02) options.push({ label: pillLabel(op, change.length ? change : several), ops: change.map((x) => ({ op, page: x.id })), p });
  }
  if (!stray) options.push(...reorder(request, answers, called !== undefined ? [called] : names.map((p) => p.id), tree.nodes.filter((n) => n.side).reduce((s, n) => s + chance(target, n.id), 0)));
  const sided = dockable(catalog);
  for (const [type, def] of sided)
    for (const side of def.sides!) {
      const p = chance(intent, "dock") * chance(answers.side, side) * (sided.length === 1 ? 1 : Math.max(likely(type), ...tree.nodes.filter((n) => n.type === type).map((n) => chance(target, n.id))));
      if (p < 0.02) continue;
      const there = tree.nodes.find((n) => n.type === type), [add] = there ? [] : show(type, {}, request, target);
      options.push({ label: `Move ${titled(type, def)} to the ${side}`, ops: there ? (there.side === side ? [] : [{ op: "dock", id: there.id, side }]) : add?.op === "insert" ? [{ ...add, side }] : [], p, type });
    }
  const named = Math.max(0, ...page.map(({ v }) => v)), moved = (["first", "last", "bigger", "smaller"] as const).reduce((s, m) => s + wants(m), 0);
  return {
    options: together(options),
    ...(best >= 0.5 && { named: Object.keys(catalog.widgets).find((type) => likely(type) === best)! }),
    missing: (shows + lent) * missing * (1 - named) + moved * away * missing + unlisted + (["go", "pin", "unpin"] as const).reduce((s, m) => s + chance(intent, m), 0) * noPage * (1 - fits),
    absent: chance(intent, "remove") * away,
    offTopic: other - lentOther,
  };
}

/** "revenue as a line": about how a widget looks, so it is no question. */
const restyles = (text: string, def: WidgetDef): boolean => /\b(?:as|into|to|instead of|rather than|switch|change|turn|make)\b/i.test(text) && choosable(def).some(([, spec]) => !range(spec) && spec.some((v) => typeof v === "string" && !/^(?:day|week|month|quarter|season|year|today|tomorrow|tonight|yesterday)/.test(v) && new RegExp(`\\b${words(v)}s?\\b`, "i").test(text)));

/** A widget and what it can show: "key number (one number from the shop: revenue, orders)". */
function shows(type: string, def: WidgetDef): string {
  const values = variants(type, def).slice(1).map(({ prop, value }) => meaning(def, prop!, value!) ?? words(String(value)));
  return `${titled(type, def)} (${def.about}${values.length ? `: ${values.join(", ")}` : ""})`;
}

/**
 * Asks the model about one request. Questions asked together influence each other, and whether a widget helps at all
 * is judged much better alone. So that is asked at the same time, but apart, unless they plainly want something else.
 */
async function hear(request: Request, decide: Decider, whole?: string): Promise<Record<string, Answer>> {
  const state = describeState(request, whole), widgets = Object.entries(request.catalog.widgets);
  const pages = pagesOf(request);
  const [answers, more, menu] = await Promise.all([
    decide(state, questions(request)),
    said(request.text) || !widgets.length ? {} : decide(state, { helps: { type: "noul", instructions: `The dashboard can only show these: ${widgets.map(([type, def]) => shows(type, def)).join("; ")}. Would seeing one of them give the user what they ask for? No if they want something done, such as sending, booking or changing a record. No if they want a reason, advice or a prediction, or information that none of these has.` } }),
    pages.length && aboutPages(request.text) ? decide({ ...(request.about && { app: request.about }), request: request.text }, menuQuestions(pages)) : {},
  ]);
  return { ...(pages.length ? heedMenu(request.text, pages, calledPages(request), { ...answers, ...menu }) : answers), ...more };
}

const STORY = /^(?:so )?(?:i|we)(?:\s?['’]?(?:m|ve|re)| have| am| are| got| run| work| only have)\b/i;

/** What the questions are about. */
export function describeState({ text, tree, catalog, about, last = [] }: Request, whole?: string) {
  // Only when they point at something. Otherwise it draws the model to this widget or page even if they name another.
  const touched = !POINTS.test(text) ? [] : tree.nodes.filter((n) => last.includes(n.id)).map((n) => describe(n, catalog));
  const page = catalog.page === undefined || !POINTS.test(text) ? undefined : pagesOf({ text, tree, catalog }).find((p) => p.id === catalog.page)?.name;
  return { ...(about && { app: about }), ...(page && { "this page": page }), ...(touched.length && { "last changed": touched }), ...(whole && { "part of": whole }), request: text };
}

/** "show top products and low stock": the parts of a longer request. */
const split = (text: string) => text.split(/\s*(?:[,;]|\band then\b|\bthen\b|\band\b|\bplus\b)\s*/i).filter((t, _, all) => /[a-z0-9]/i.test(t) && (all.length === 1 || !chat(t)));

const VERB = /^(also |then |please )*(show|hide|add|remove|drop|delete|put|move|make|open|go|give|get|take|bring|change|switch|set|use|turn|swap|replace|lose|ditch|shrink|enlarge|undo|clear)\b/i;

function judge(request: Parameters<typeof readings>[0], answers: Record<string, Answer>, limits: Limits): Outcome {
  const { options, missing, absent, offTopic } = readings(request, answers), [top] = options, not = Math.max(missing, absent, offTopic), { catalog, tree } = request;
  const locked = catalog.page !== undefined && catalog.pages?.[catalog.page]?.malleable === false;
  if (!top || top.p < limits.ask || not > top.p) return { kind: "cant", reason: locked && not !== offTopic && !tree.nodes.some((n) => !n.side) ? "locked" : not === absent && absent > 0 ? "absent" : not === offTopic && offTopic > 0 ? "off-topic" : "missing" };
  const refused = (o: (typeof options)[number]) => o.stays || (locked && o.ops.some((op) => changesPage(catalog, tree, op)));
  if (refused(top)) return { kind: "cant", reason: "locked" };
  if (top.full) return { kind: "cant", reason: "no-room" };
  const plain = ({ label, ops, undo, go, p }: Suggestion): Suggestion => ({ label, ops, p, ...(undo && { undo }), ...(go !== undefined && { go }) });
  const guesses = options.filter((o) => (o.ops.length || o.undo || o.go !== undefined) && !refused(o) && o.p >= limits.ask).slice(0, 3).map(plain);
  // "remove the number", with two of them: whichever is likelier is still a coin toss.
  const tie = options.some((o) => o.target && top.target && o.target !== top.target && o.p >= top.p * TIE);
  if ((top.p < limits.act || (tie && guesses.length > 1)) && guesses.length) return { kind: "ask", options: guesses };
  // Showing something is only an answer if it tells them what they ask. Changing a widget that is there always is.
  const helps = !top.shows || (top.ops.length > 0 && top.ops.every((op) => op.op === "set")) || restyles(request.text, catalog.widgets[top.type!]!) ? 1 : answers.helps?.type === "noul" ? answers.helps.noul : 1;
  if (helps < HELPS.sure) {
    // "why did sales drop": a chart of sales doesn't say why, but may still be of use. So offer it.
    const offer = helps >= HELPS.offer || beyond(request.text) === "why" ? guesses.filter((o) => o.ops.length).slice(0, 2) : [];
    return offer.length ? { kind: "ask", options: offer } : { kind: "cant", reason: missing > chance(answers.intent, "other") ? "missing" : "off-topic" };
  }
  return top.ops.length || top.undo || top.go !== undefined ? { kind: "do", ...plain(top) } : { kind: "same", label: top.label };
}

/** "hide the sales charts": asks about every widget on the screen, yes or no, and finds all that fit. */
async function each(request: Request, move: Move, p: number, decide: Decider): Promise<(Suggestion & { count: number }) | null> {
  const { tree, catalog } = request, ids = tree.nodes.map((n) => n.id);
  const answers = await decide(describeState(request), Object.fromEntries(tree.nodes.map((n) => [n.id, { type: "noul" as const, instructions: `Is this one of the widgets they mean? ${describe(n, catalog)}` }])));
  const meant = tree.nodes.filter((n) => { const a = answers[n.id]; return a?.type === "noul" && a.noul >= 0.6; });
  // Matching nearly everything means the question wasn't understood. Wiping the screen has its own request.
  if (!meant.length || meant.length === ids.length) return null;
  const ops = (move === "first" ? [...meant].reverse() : meant).flatMap((n) => moveOps(move, n, request));
  return { label: `${MOVES[move][1]} ${meant.map((n) => name(n.type, n.props, catalog.widgets[n.type]!)).join("; ")}`, ops, p, count: meant.length };
}

/** Whether an "and" is inside a widget's or page's own name or description: "profit and loss". */
function joining({ catalog }: Request): (left: string, right: string) => boolean {
  const texts = [...Object.entries(catalog.widgets).flatMap(([type, def]) => [titled(type, def), def.about, ...Object.values(def.meanings ?? {}).flatMap((m) => Object.values(m))]), ...Object.values(catalog.pages ?? {}).flatMap((p) => [p.name ?? "", p.about ?? ""])].map((t) => ` ${plainly(t)} `);
  return (left, right) => { const a = plainly(left).split(" ").at(-1), b = plainly(right).split(" ")[0]; return !!a && !!b && texts.some((t) => t.includes(` ${a} and ${b} `)); };
}

/**
 * Does a message with several requests one by one, each on the screen that the ones before it left. The model is asked
 * about all of them at once, so this takes hardly longer than one. Only "make them bigger" waits, because what it
 * means may not be on the screen yet. Null if cutting it up made no sense.
 */
async function inTurn(request: Request, decide: Decider, limits: Limits): Promise<Outcome | null> {
  // Pages and places have ways of their own to name two things in one request.
  const whole = (text: string) => (pagesOf(request).length > 0 && NAV.test(text.replace(/\b(?:the|my|this|a) page\b/gi, ""))) || relationIn({ ...request, text }) !== undefined;
  const clauses = clausesOf(request.text, joining(request)).map((c) => (whole(c.text) || (pagesOf(request).length > 0 && going(c.text) && c.units.slice(1).every((u) => !VERB.test(u))) ? { ...c, units: [c.text] } : c));
  if (clauses.flatMap((c) => c.units).length < 2) return null;
  // "You know the page about visitors? Put that in my sidebar": the first half only says which page.
  if (clauses.some((c, i) => i > 0 && aboutPages(c.text) && POINTS.test(c.text) && !calledPages({ ...request, text: c.text }).length && ((!complete(clauses[i - 1]!.text) && !said(clauses[i - 1]!.text)) || /\bpage (?:for|about|on|with) (?:that|this|it|them)\b/i.test(c.text)))) return null;
  // "where do i go to pack and send stuff": two things to do on one page.
  if (pagesOf(request).length && clauses.slice(1).every((c, i) => /\b(?:where (?:do|can|would|should) i|page (?:where|to|for|about))\b/i.test(clauses[0]!.text) && !VERB.test(c.text) && /^\s*(?:and|or|n|&)\s*$/i.test(request.text.slice(request.text.indexOf(clauses[i]!.text) + clauses[i]!.text.length, request.text.indexOf(c.text))))) return null;
  const listen = (text: string) => {
    const part = { ...request, text }, first = exact(part) ? undefined : hear(part, decide, alone(text) ? undefined : request.text);
    first?.catch(() => {}); // reported when it is used
    return first;
  };
  const heard = clauses.map((c, i) => (c.units.length > 1 && upward(c.text) ? [...c.units].reverse() : c.units).map((text) => ({ text, first: i > 0 && pointing(text) ? undefined : listen(text) })));

  const done: Suggestion[] = [], same: string[] = [], unsure: string[] = [];
  let { tree, last } = request, go: string | undefined, it: string | undefined;
  const take = async (text: string, first?: ReturnType<Decider>): Promise<boolean> => {
    const one = await single({ ...request, text, tree, last, ...(it !== undefined && { it }) }, decide, limits, first);
    // "I have a tiny laptop, can it all be tighter": a story may name something to see, but changes nothing that is here.
    if (heard.length > 1 && STORY.test(text) && !said(text) && one.kind === "do" && one.ops.length && one.ops.every((op) => ["resize", "move", "density"].includes(op.op))) return true;
    if (one.kind === "same") { same.push(one.label); return true; }
    // "I don't need the map or the reviews. Take both away" is never about the whole page.
    if (one.kind === "do" && one.ops.length && pointing(text) && tree.nodes.length > 1 && !propose(request.catalog, [], one.ops, tree).nodes.some((n) => !n.side)) return false;
    // Once they open another page, the rest is about a screen that isn't here.
    if (one.kind !== "do" || one.undo || (go !== undefined && one.ops.some((op) => changesPage(request.catalog, tree, op)))) return false;
    done.push(one);
    if (one.unsure) unsure.push(...one.unsure);
    go = one.go ?? go;
    it = one.go ?? one.ops.flatMap((op) => (op.op === "pin" ? [op.page] : []))[0] ?? it;
    if (one.ops.length) tree = propose(request.catalog, [], one.ops, tree);
    return true;
  };
  const touched = (from: number) => done.slice(from).flatMap((d) => d.ops.flatMap((op) => ("id" in op && op.op !== "remove" ? [op.id] : [])));
  for (const [i, units] of heard.entries()) {
    const from = done.length, missed: string[] = [];
    for (const { text, first } of units) if (!(await take(text, first))) missed.push(text);
    // "high and low water": two halves of one name.
    if (missed.length && !(units.length > 1 && (await take(clauses[i]!.text)))) unsure.push(...missed);
    const now = touched(from);
    if (now.length) last = now; // "show reviews and make them bigger"
  }
  if (!done.length && same.length && !unsure.length) return { kind: "same", label: same.join(". ") };
  if (!done.length || (done.length === 1 && unsure.length && !clauses.slice(1).some((c) => complete(c.text)))) return null;
  return { kind: "do", label: labels(done.map((d) => d.label)), ops: done.flatMap((d) => d.ops), p: Math.min(...done.map((d) => d.p)), ...(go !== undefined && { go }), ...(unsure.length && { unsure }) };
}

/** Works out what a request means for this user's screen. Nothing is changed or saved. */
export async function interpret(typed: Request, decide: Decider, limits: Limits = LIMITS): Promise<Outcome> {
  const request = spelled(typed), whole = exactScreen(request);
  if (whole) return whole;
  return (await inTurn(request, decide, limits)) ?? single(request, decide, limits);
}

/** `heard`: what the model already said about it. */
async function single(request: Request, decide: Decider, limits: Limits, heard?: ReturnType<Decider>): Promise<Outcome> {
  const parts = split(request.text), verbs = parts.slice(1).some((part) => VERB.test(part));
  const plain = verbs ? null : exact(request);
  if (plain) return plain;

  const clear = parts.length > 1 && parts.length <= 4 ? exactParts(request, parts) : [];
  /** Works through the parts in order, each on the screen that the ones before it left. Returns what is clear, and what isn't. */
  const oneByOne = (heard: readonly (Record<string, Answer> | null)[]) => {
    const done: Suggestion[] = [], unsure: string[] = [];
    let go: string | undefined, it: string | undefined;
    let { tree, last } = request;
    heard.forEach((a, i) => {
      const part = { ...request, text: parts[i]!, tree, last, ...(it !== undefined && { it }) }, one = a ? judge(part, a, limits) : (exact(part) ?? clear[i]!);
      // Once they open another page, the rest is about a screen that isn't here.
      if (one.kind === "do" && !one.undo && !(go !== undefined && one.ops.some((op) => changesPage(request.catalog, tree, op)))) {
        done.push(one);
        go = one.go ?? go;
        it = one.go ?? one.ops.flatMap((op) => (op.op === "pin" ? [op.page] : []))[0] ?? it;
        const now = one.ops.flatMap((op) => ("id" in op && op.op !== "remove" ? [op.id] : []));
        if (now.length) last = now; // "show reviews and make them bigger"
        if (one.ops.length) tree = propose(request.catalog, [], one.ops, tree);
      } else if (one.kind !== "same") unsure.push(parts[i]!);
    });
    return { done, unsure, both: (): Outcome => ({ kind: "do", label: labels(done.map((d) => d.label)), ops: done.flatMap((d) => d.ops), p: Math.min(...done.map((d) => d.p)), ...(go !== undefined && { go }), ...(unsure.length && { unsure }) }) };
  };
  if (clear.length && clear.every((o) => o)) {
    const { done, unsure, both } = oneByOne(clear.map(() => null));
    if (done.length && !unsure.length) return both();
  }

  const answers = await (heard ?? hear(request, decide)), several = answers.several?.type === "noul" ? answers.several.noul : 0;
  const whole = judge(request, answers, limits);

  // "add orders and stock to my sidebar" is one request, unless a second verb says otherwise.
  if (whole.kind === "do" && whole.ops.length > 1 && whole.ops.every((op) => op.op === "pin" || op.op === "unpin") && !verbs) return whole;
  // So is "where do i go to pack and send stuff".
  if (whole.kind === "do" && whole.go !== undefined && going(request.text) && (!verbs || /\b(?:that|the right) page\b/i.test(request.text))) return whole;
  // The model doesn't always hear two requests in "show reviews and hide the map". A second verb gives it away, and
  // settings hardly count as "things", as in "dark, and hide the visits". Trying costs little.
  const list = several >= 0.5 || verbs || (request.catalog.settings && chance(answers.intent, "screen") >= 0.3);
  if (list && clear.length) {
    // "hide the map" stands on its own, and the other half would only confuse it. "low stock" needs the whole.
    const { done, unsure, both } = oneByOne(await Promise.all(parts.map((text, i) => (clear[i] ? null : hear({ ...request, text }, decide, VERB.test(text) || alone(text) ? undefined : request.text)))));
    // If the parts make no sense on their own, the "and" probably wasn't a list.
    if (done.length && (done.length > 1 || whole.kind !== "do" || (verbs && unsure.length))) return both();
  }

  if (whole.kind === "cant" && whole.reason === "locked") return whole;
  const move = (Object.keys(MOVES) as Move[]).find((m) => chance(answers.intent, m) >= 0.5);
  if (move && request.tree.nodes.length > 1 && (several >= 0.5 || whole.kind === "ask")) {
    const all = await each(request, move, chance(answers.intent, move), decide);
    if (all?.ops.length) {
      const { count, ...change } = all;
      // They may have meant one or all of them, so offer both.
      return count > 1 && several < 0.5 && whole.kind === "ask" ? { kind: "ask", options: [change, ...whole.options] } : { kind: "do", ...change };
    }
  }
  // "hide the goal", with no goal on this page. The rest is for requests that name nothing, so stop here.
  const type = POINTS.test(request.text) ? undefined : readings(request, answers).named;
  if (move && whole.kind !== "do" && type !== undefined && !request.tree.nodes.some((n) => n.type === type)) return move === "remove" ? { kind: "cant", reason: "absent" } : whole;
  // "bigger please" names nothing, so it means what they were just working on.
  const recent = request.tree.nodes.filter((n) => request.last?.includes(n.id));
  // Removing is never a guess: then they are asked which one.
  if (move && move !== "remove" && recent.length && whole.kind !== "do" && Math.max(chance(answers.target, "(absent)"), ...request.tree.nodes.map((n) => chance(answers.target, n.id))) < 0.35) {
    const ops = recent.flatMap((n) => moveOps(move, n, request)), label = `${MOVES[move][1]} ${recent.map((n) => name(n.type, n.props, request.catalog.widgets[n.type]!)).join("; ")}`;
    return ops.length ? { kind: "do", label, ops, p: chance(answers.intent, move) } : { kind: "same", label };
  }
  // "make that bigger", with nothing to point at.
  if (move && request.tree.nodes.length > 1 && whole.kind === "cant" && chance(answers.target, "(absent)") < 0.5) {
    const p = chance(answers.intent, move), options = [...request.tree.nodes].sort((a, b) => chance(answers.target, b.id) - chance(answers.target, a.id)).map((n) => ({ label: `${MOVES[move][1]} ${name(n.type, n.props, request.catalog.widgets[n.type]!)}`, ops: moveOps(move, n, request), p })).filter((o) => o.ops.length).slice(0, 4);
    if (options.length) return { kind: "ask", options };
  }
  return whole;
}

export { httpAsk, type Ask, type Here } from "./ask.js";
export { loadSmall, readAhead, smallFirst, smallModel, trySmall, type SmallModel } from "./small.js";
