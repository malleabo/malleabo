import type { Answer, Decider, Question } from "./index.js";

const INTENTS: [string, RegExp][] = [
  ["place", /\b(next to|beside|above|below|under|swap)\b/],
  ["pin", /\b(add|put|pin)\b.*\b(sidebar|menu)\b/],
  ["unpin", /\b(remove|hide|take|drop|unpin)\b.+\b(from|out of|off)\b.*\b(sidebar|menu)\b/],
  ["dock", /\b(to|on|at) the (left|right|top|bottom)\b/],
  ["go", /\b(open|go to|take me|back to)\b/],
  ["screen", /\b(compact|tighter|roomier|undo|go back|clear everything|start over|dark|light)\b/],
  ["remove", /\b(remove|hide|drop|delete|lose|without|get rid)\b/],
  ["bigger", /\b(bigger|larger|enlarge)\b/],
  ["smaller", /\b(smaller|shrink)\b/],
  ["first", /\b(first|top of|to the top|at the top)\b/],
  ["last", /\b(last|bottom)\b/],
  ["show", /./],
];
const SCREENS: [string, RegExp][] = [["compact", /compact|tighter/], ["roomy", /roomier/], ["undo", /undo|go back/], ["clear", /clear|start over/], ["other", /./]];
const COMMON = new Set("the an and or of to in on at is are was for me my our we us it its this that show see want need how what which who with no not all one".split(" "));
const stems = (text: string) => new Set((text.toLowerCase().match(/[a-z]{2,}|\d+/g) ?? []).filter((w) => !COMMON.has(w)).map((w) => w.replace(/(ies|s)$/, "")));

/**
 * A stand-in for a decision model that only matches words. It needs no account and costs nothing, so you can
 * build and test your setup before you choose a model. It understands "hide orders", not "I'm sick of orders".
 */
export const matchWords: Decider = async (state, questions) => {
  if (questions.menu) return {}; // it has answered that already, along with the rest
  const text = typeof state === "object" && state && "request" in state ? String(state.request).toLowerCase() : "", words = stems(text);
  let said = words;
  const overlap = (about: string) => [...stems(about)].filter((w) => said.has(w)).length;
  const answer = (name: string, q: Question): Answer => {
    if (name === "helps") return { type: "noul", noul: 1 }; // it only knows words, so it can't tell
    if (q.type === "noul") return { type: "noul", noul: name === "several" ? (/,|\band\b/.test(text) ? 0.8 : 0.1) : overlap(q.instructions.split("? ")[1] ?? "") ? 0.9 : 0.1 };
    // "revenue next to orders": the first one moves, the second one stays.
    const [, one = "", two = ""] = /^(.*?)\b(?:next to|beside|above|below|under|and|with)\b(.*)$/.exec(text) ?? [];
    if (name === "mover" || name === "near") said = stems(name === "mover" ? one : two);
    else said = words;
    const options = Object.keys(q.criteria), rule = name === "intent" ? INTENTS : name === "screen" ? SCREENS : null;
    let choice = rule?.find(([option, r]) => option in q.criteria && r.test(text))?.[0];
    if (!choice) {
      const none = options.filter((o) => o === "missing" || o.startsWith("(")), scored = options.filter((o) => !none.includes(o)).map((o) => ({ o, n: 2 * overlap(o.replace(/(?<=[a-z0-9])(?=[A-Z])/g, " ")) + overlap(q.criteria[o]!) })).sort((a, b) => b.n - a.n);
      choice = scored[0]?.n ? scored[0].o : /\b(it|that|this)\b/.test(text) && "(that)" in q.criteria ? "(that)" : none[0] === "(that)" ? "(absent)" : (none[0] ?? options[0]!);
    }
    return { type: "choice", choice, probabilities: Object.fromEntries(options.map((o) => [o, o === choice ? 0.9 : 0.1 / Math.max(1, options.length - 1)])) };
  };
  return Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, answer(name, q)]));
};
