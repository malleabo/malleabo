/** Requests about an app's pages, and the menu that lists them. English only. */
import type { Answer, Question } from "./index.js";

/** What people call the menu. */
const LIST = "side ?bar|side[- ]?(?:panel|nav|menu|list)|menu|navigation|nav|navbar|tabs?|pills?|chips?|shortcuts?|(?:list|bar|panel|column|menu) (?:on|at|to|down) the (?:left|side)|left(?:[- ]hand)?(?: side)? (?:list|bar|panel|column)";
const MENU = new RegExp(`\\b(?:${LIST})\\b`, "i");
/** The same, or a page. */
export const NAV = new RegExp(`\\b(?:${LIST}|pages?)\\b`, "i");
/** "put reviews on this page", "to the top of the page": about what is on it, not about the page. */
const ONTO = /\b(?:on|to|in|onto) (?:here|this (?:page|screen))\b|\bhere (?:too|as well|also)\b|\bright here\b/i;
const HERE = new RegExp(`${ONTO.source}|\\b(?:top|bottom|end|start|foot) of (?:the|this|my) (?:page|screen)\\b`, "gi");
/** "take me to the refunds". Without a word like this, "how are people finding us" is a question for a widget. */
const GOING = /\b(?:go(?:ing)? (?:back |over )?(?:to|there)|goto|open|opne|(?:take|get|bring|send) me|bring up|pull up|switch(?: back| over)? to|jump(?: back| over)?(?: to)?|back to|over to|head(?: back| over)? to|visit|navigate|where (?:do|can|would) i (?:go|do)|(?:need|want|like) to be (?:on|in))\b/i;
/** Whether it may be about the pages at all. If not, the model isn't asked. */
export const aboutPages = (text: string): boolean => { const said = text.replace(HERE, " "); return NAV.test(said) || GOING.test(said); };
export const going = (text: string): boolean => GOING.test(text);
/** Without "on this page", which is where everything goes anyway. */
export const offPage = (text: string): string => text.replace(HERE, (some) => (ONTO.test(some) ? " " : some));
const SPOT = /\b(?:top|bottom|first|last|end|start|above|below|under|before|after|up|down|higher|lower)\b/i;
const AWAY = /\b(?:hide|remove|delete|drop|rid|lose|ditch|off|out|away|gone|without|(?:don'?t|do not) (?:want|need))\b/i;
/** "keep this in my tabs": the page that is open. */
const THIS = /\bthis (?:one|page|tab|screen)\b|\bthis (?=in|on|off|out|from|to|as|at|the first|the last)\b/i;
export const thisPage = (text: string): boolean => THIS.test(text.replace(HERE, " ")) && NAV.test(text);

export interface Page { id: string; name: string; about?: string; pinned: boolean }

const KINDS = { go: "Go to another page of the app, or back to one", pin: "Add a page to the menu, or keep it there", unpin: "Take a page out of the menu", order: "Change the order of the pages in the menu: put one at the top, at the bottom, or by another one" };
type Kind = keyof typeof KINDS;

/**
 * Asked apart from the other questions, which would draw the answers away from the pages. Which page is open isn't
 * mentioned: the model would mostly pick that one.
 */
export const menuQuestions = (pages: readonly Page[]): Record<string, Question> => ({
  menu: { type: "choice", instructions: "The app has several pages, and a menu (also called sidebar, nav, tabs or list on the left) that lists them. What does the user want?", criteria: { ...KINDS, other: "None of these. They want to see or change something on the page itself, or something else" } },
  where: { type: "choice", instructions: "Which page of the app do they mean?", criteria: { ...Object.fromEntries(pages.map((p) => [p.id, p.about ? `${p.name} (${p.about})` : p.name])), "(none)": "None of these pages" } },
});

const chance = (a: Answer | undefined, option: string) => (a?.type === "choice" ? (a.probabilities[option] ?? 0) : 0);
const chosen = (probabilities: Record<string, number>): Answer => ({ type: "choice", choice: Object.keys(probabilities).reduce((a, b) => (probabilities[b]! > probabilities[a]! ? b : a)), probabilities });

/** Puts what the model said about the menu into its other answers. `called`: pages they call by name. */
export function heedMenu(text: string, pages: readonly Page[], called: readonly Page[], { menu, where, ...answers }: Record<string, Answer>): Record<string, Answer> {
  const { intent } = answers, kinds = Object.keys(KINDS) as Kind[];
  if (intent?.type !== "choice") return answers;
  const said = text.replace(HERE, " "), listed = MENU.test(said);
  if (said !== text && !listed) {
    // "put the wholesale orders on this page as well": what sounds like a page is something to show.
    const p = { ...intent.probabilities }, stray = kinds.reduce((sum, k) => sum + (p[k] ?? 0), 0), left = 1 - stray;
    for (const k of kinds) if (k in p) p[k] = 0;
    if (ONTO.test(text) || left < 0.05) p.show = (p.show ?? 0) + stray;
    else for (const k in p) p[k]! /= left;
    return { ...answers, intent: chosen(p) };
  }
  if (!aboutPages(text)) {
    // Nothing here is about pages, so what the model gave those goes to the rest. "reviews first" may sound like sorting them.
    const p = { ...intent.probabilities }, fits = chance(answers.widget, "missing") < 0.5, idle = kinds.filter((k) => (k !== "order" || !SPOT.test(text)) && (k !== "go" || !called.length || fits)), left = 1 - idle.reduce((sum, k) => sum + (p[k] ?? 0), 0);
    if (left < 0.4) return answers; // it is sure of itself
    for (const k in p) p[k] = idle.includes(k as Kind) ? 0 : p[k]! / left;
    return { ...answers, intent: chosen(p) };
  }
  if (menu?.type !== "choice" || where?.type !== "choice") return answers;
  const p = Object.fromEntries(kinds.map((k) => [k, chance(menu, k)])) as Record<Kind, number>;
  const move = (from: Kind[], to?: Kind) => { for (const k of from) { if (to) p[to] += p[k]; p[k] = 0; } };
  // "move the goal to the top" sounds like the menu, but names neither that nor a page.
  if (!NAV.test(said) && !called.length) move(["pin", "unpin", "order"]);
  // "stocks to the bottom of the menu" names both, so it is about nothing else.
  if (listed && called.length) p[SPOT.test(said) ? "order" : AWAY.test(said) ? "unpin" : "pin"] += chance(menu, "other");
  // "I need to be on the page for refunds", which is in the menu already.
  const likely = called[0] ?? pages.reduce((a, b) => (chance(where, b.id) > chance(where, a.id) ? b : a));
  if (!listed && likely.pinned && !thisPage(text)) move(["pin"], "go");

  const other = 1 - kinds.reduce((s, k) => s + p[k], 0), rest = Object.entries(intent.probabilities).filter(([k]) => !(k in KINDS)), sum = rest.reduce((s, [, v]) => s + v, 0);
  return {
    ...answers,
    intent: chosen({ ...p, ...Object.fromEntries(rest.map(([k, v]) => [k, sum ? (v / sum) * other : 0])) }),
    page: where,
  };
}

/** Whether two letters traded places, or one is missing, extra or different inside the word. Endings make other words: "figured". */
function slip(typed: string, name: string): boolean {
  if (typed[0] !== name[0] || Math.abs(typed.length - name.length) > 1) return false;
  let i = 0, j = 0;
  while (i < Math.min(typed.length, name.length) && typed[i] === name[i]) i++;
  while (j < Math.min(typed.length, name.length) - i && typed.at(-1 - j) === name.at(-1 - j)) j++;
  const a = typed.slice(i, typed.length - j), b = name.slice(i, name.length - j);
  if (a.length === 2 && b.length === 2 && a[0] === b[1] && a[1] === b[0]) return true;
  if (name.length >= 9 && typed.length === name.length && a.length <= 3) return i >= 4;
  return name.length >= 6 && a.length <= 1 && b.length <= 1 && j > 0;
}

/** Corrects the names of pages: "overveiw", "front-desk". Leaves alone what is a word in this app. */
export function respell(text: string, names: readonly string[], known: (word: string) => boolean): string {
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)], low = words.map((w) => w[0].toLowerCase()), edits: [from: number, to: number, name: string][] = [];
  for (const name of names) {
    const parts = name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], whole = parts.join("");
    for (let i = 0; i < words.length; i++)
      for (let n = 1; n <= parts.length + 1 && i + n <= words.length; n++) {
        const some = low.slice(i, i + n), typed = some.join("");
        if (some.join(" ") === parts.join(" ") || (typed !== whole && (n > parts.length || some.every(known) || !slip(typed, whole)))) continue;
        const last = words[i + n - 1]!;
        // "to day" may be two words. "up-keep" isn't.
        if (typed === whole && n > parts.length && whole.length < 6) continue;
        edits.push([words[i]!.index, last.index + last[0].length, name]);
      }
  }
  return edits.sort((a, b) => b[0] - a[0]).filter(([, to], i, all) => !i || to <= all[i - 1]![0]).reduce((t, [from, to, name]) => t.slice(0, from) + name + t.slice(to), text);
}
