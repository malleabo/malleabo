/**
 * Cuts a message that asks for several things into requests that make sense on their own. The model is good at one
 * request and poor at three, so "forecast and spares to the bottom. alarms can go" becomes "forecast to the bottom",
 * "spares to the bottom" and "alarms can go".
 *
 * This only looks at the words around the names, and English ones only. What the names mean is up to the model.
 */

const POLITE = "(?:(?:also|then|and|so|but|oh|do(?! not)|ok|okay|hey|hi|please|pls|plz|just|now|actually|maybe|finally|can|could|would|will|you|we|i|id|i'd|i’d|ill|i'll|let's|lets|like(?: you)? to|like|to|want(?: you)? to|need(?: you)? to|gotta|go ahead and)\\s+)*";
/** Says what to do with the names after it, all by itself. */
const DOES = "show(?: me)?|see|give me|add|bring back|hide|remove|delete|ditch|lose|bin|chuck|scrap|dump|kill|axe|clear|get rid of|(?:do not|don't|don’t|dont|no longer) (?:need|want)|take (?:away|out|off|down)|shrink|enlarge|expand|widen|open|go to|undo|swap|replace|switch|change|set|turn|use|pin|unpin|no more";
/** Needs an ending: "make the map" … "bigger". */
const NEEDS = "put|move|stick|shove|push|pop|place|send|bring|pull|make|cut|get(?! rid)|take|drop|have|throw|blow";
/** Asks for something to look at. Any ending may follow. */
const WANTS = "want|need|show(?: me)?|see|give me|have|add|bring back";
/** "i keep missing it" tells something. "i want" asks. */
const TELLS = "(?!(?:(?:so|and|but|cos|because) )*(?:i|we|they|he|she) (?:just |only |always |never |still |already )*(?!want|wanna|need|gotta|would|d\\b|can|could|do\\b|dont|don't|don’t|no longer|also|really|just|now|like|have to|should|might)[a-z]+)";
const starts = (verbs: string) => new RegExp(`^${TELLS}${POLITE}(?:${verbs})\\b`, "i");
const FRONT = starts(`${DOES}|${NEEDS}|want|need`), DOING = starts(DOES), DROPPING = starts("take|drop|throw"), OPEN = starts(NEEDS), WANTING = starts(WANTS), LOOKING = starts("show(?: me)?|see|give me|want|need|add|open|go to|bring back"), CHANGING = starts("swap|replace|switch|change|set|turn|use|pin|unpin|open|go to|undo");
const LEAD = new RegExp(`^${TELLS}${POLITE}(?:${DOES}|${NEEDS}|want|need)\\b`, "i");

/** What should become of the names before it. */
const PLACE = "(?:right |all the way |way |down |up |back )*(?:to|at|on|near|towards?|in) (?:the )?(?:very |page |screen )*(?:top|bott?om|end|start|front|back)\\b|(?:up|on) top\\b|(?:down|up)(?: (?:there|here|the page|a bit|below))?$|(?:first|last)(?: (?:thing|please|pls|too))*$|down (?:the|at the) bott?om|(?:above|over|before|below|under|underneath|beneath|after) (?:all |every)?(?:of )?(?:the )?(?:rest|others|everything(?: else)?|thing else|all else)\\b";
const SIZE = "(?:way |much |a (?:bit|lot|little|touch) |even |too |so |really |nice and |super )*(?:big+er|larger|smaller|wider|narrower|huge|massive|tiny|enormous|full width|full size|half the size)\\b|(?:too|way|so|really|nice and) (?:big|small|large|wide|little)\\b|(?:shrink|shrunk|grow|enlarged)\\b|(?:hogging|eating|filling|swallowing)\\b|(?:takes?|taking)(?: up)? (?:too|so|half|all|loads|most)";
const GONE = "(?<!going )(?:off|away|out|gone)(?: (?:here|the (?:page|screen|dashboard|board)|of (?:here|the way)|too|please|pls|completely|altogether|entirely|for now))*$";
const HELPS = "(?:be|can|could|should|must|may|needs?|ought|has|have|goes|go|belongs?|is|are|isnt|isn't|arent|aren't|looks?|sits?|wants?|deserves?|gets?)";
const RESULT = new RegExp(`(?:^|\\s)(?:${PLACE}|${SIZE}|${GONE}|(?:can|could|should|must|may|needs? to) (?:all |both |just |probably |also |now )*(?:go|leave|be|shrink|grow|move|come|sit|get|disappear|drop|take)\\b|(?:goes|belongs?)\\b|(?:is|are) (?:not|no longer|useless|pointless)\\b)`, "i");
/** Starts the shared ending: "are both too tiny", "can go", "at the top". */
const ENDS = new RegExp(`\\s(?:both |all |each )?(?:${HELPS}\\s|${PLACE}|${SIZE}|${GONE})`, "i");
const MODAL = new RegExp(`\\s${HELPS}\\s(?!of\\b)`, "i");
const POINTING = /\b(?:(?:that|this|those|these) (?:list|chart|graph|table|thing|one|map|number|panel|tile|widget|box|card)s?|it|em|them|they|that one|the lot|(?:all|both) of (?:them|those|these)|all (?:two|three|four)|both(?= (?:off|away|out|of|to|at|big|small|large|go)|$)|(?:that|this|those|these)(?=$| (?:please|pls|on|off|away|out|to|at|up|down|under|underneath|below|beneath|above|over|first|last|here|a bit|big+er|larger|smaller|wider|huge)\b))\b/i;
/** Small talk, and what they say about themselves. */
const CHAT = /^(?:hi|hiya|hey|hello|(?:good )?(?:morning|afternoon|evening)|thanks?|thank you|thx|ta|cheers|please|pls|ok|okay|right|sorry)(?: (?:there|all|team|so much|a lot|a million|you|again|in advance|please|a few things|everyone|mate|love))*$/i;
const SELF = /^(?:so )?(?:i|im|i'm|i’m|i've|i’ve|ive|we|we're|we’re|my eyes)\b/i, ASKS = /^(?:so |also )?(?:can|could|would|should) (?!you\b|we\b|i\b|it\b|they\b|that\b)/i;
/** Only a complaint. What to do about it may follow: "too tiny, make em bigger". */
const MOANS = /\b(too|so|way too|hogging|eating|filling|swallowing|tak(?:es?|ing) up|useless|pointless|no (?:use|good|interest|need)|not (?:my|interested)|nobody|no one|never|dont care|don't care|sick of|tired of)\b/i;

const UNWANTED = starts("(?:do not|don't|don’t|dont|no longer) (?:need|want)");

/** Says something about what was just named, without asking for anything. */
const remark = (piece: string, soft = true) => !FRONT.test(piece) && !RESULT.test(piece) && ((soft && /\s(?:it|them)\b/i.test(piece)) || /^(?:(?:my|our|the) \w+ (?:can|keeps?|never|always|will|wont)|it|them|they|no ?(?:one|body)|its|it's|never|just|cos|cause|because|since|as) /i.test(piece) || SELF.test(piece));
/** Starts with "it" or "them", after a verb if there is one: "make em bigger", "can they go". */
const AT_ONCE = new RegExp(`^(?:off|away|out|down) (?:it|they) goe?s?\\b|^${POLITE}(?:(?:${DOES}|${NEEDS}|want|need)\\s+)?(?:${POINTING.source})`, "i");
const NAMELESS = new RegExp(`^${POLITE}(?:${SIZE}|${PLACE}|${GONE})(?: (?:please|pls|thanks|too))*$`, "i");

/** Two words that belong together, whatever the app is about. */
const PAIRS = /\b(?:high (?:and|n|&) low|(?:best|top) (?:and|n|&) (?:worst|bottom)|in (?:and|n|&) out|ins (?:and|n|&) outs|com(?:e|ing) (?:and|n|&) go(?:ing)?|to (?:and|n|&) from|up (?:and|n|&) down|profits? (?:and|n|&) loss(?:es)?|paid (?:and|n|&) (?:unpaid|pending|owed)|sent (?:and|n|&) unsent|more (?:and|n|&) more|day (?:and|n|&) night|wins? (?:and|n|&) loss(?:es)?|before (?:and|n|&) after|pros (?:and|n|&) cons)\b/i;
const paired = (left: string, right: string, between: string) => PAIRS.test(`${/\S+$/.exec(left)?.[0] ?? ""}${between}${/^\S+/.exec(right)?.[0].replace(/[^\p{L}]+$/u, "") ?? ""}`);

interface Piece { from: number; to: number; hard: boolean; /** Joined to the one before by a plain "and". */ and: boolean }
/** The message cut at every full stop, comma and "and". `hard` when a sentence ended before it. */
function piecesOf(text: string, joined: (left: string, right: string) => boolean, or = false): Piece[] {
  const cuts = new RegExp(`(?<hard>[.!?;\\n]+(?=\\s|$)|\\s[-–—]\\s)\\s*(?:(?:and|also|then|but|plus|oh)\\b\\s*)*|\\s*,\\s*(?:(?:and|also|then|but|plus|or)\\b\\s*)*|(?<!\\bi)\\s+(?:and|then|plus|also|but|n|&|\\+${or ? "|or|nor" : ""})(?=\\s)(?:\\s+(?:and|also|then)(?=\\s))*\\s*`, "gi");
  const out: Piece[] = [];
  let from = 0, hard = false, and = false;
  for (const m of text.matchAll(cuts)) {
    const soft = m.groups?.hard === undefined;
    const left = text.slice(from, m.index), right = text.slice(m.index + m[0].length);
    if (soft && (joined(left, right) || paired(left, right, m[0]))) continue;
    if (/[\p{L}\p{N}]/u.test(text.slice(from, m.index))) out.push({ from, to: m.index, hard, and });
    else if (!out.length) hard = false;
    from = m.index + m[0].length;
    hard = !soft;
    and = /^\s+(?:and|n|&|or)\s+$/i.test(m[0]);
  }
  if (/[\p{L}\p{N}]/u.test(text.slice(from))) out.push({ from, to: text.length, hard, and });
  return out;
}

export interface Clause {
  text: string;
  /** One request for each name, when one action is asked for all of them. */
  units: string[];
}

/** `joined` says whether an "and" belongs to a name, as in "profit and loss". */
export function clausesOf(text: string, joined: (left: string, right: string) => boolean = () => false): Clause[] {
  const said = (p: Piece) => text.slice(p.from, p.to), pieces = piecesOf(text, joined).filter((p, _, all) => all.length === 1 || !CHAT.test(said(p).trim())), groups: Piece[][] = [];
  pieces.forEach((p, i) => {
    const group = groups.at(-1), now = said(p), front = FRONT.test(now), result = RESULT.test(now);
    if (!group) { groups.push([p]); return; }
    const before = group.map(said), had = { front: FRONT.test(before[0]!), result: before.some((t) => RESULT.test(t)) }, bare = !had.front && !had.result;
    const points = (AT_ONCE.test(now) && (front || result)) || (NAMELESS.test(now) && !front), moans = (!had.front || UNWANTED.test(before[0]!)) && before.some((t) => MOANS.test(t) || UNWANTED.test(t));
    let same: boolean;
    if (points && (bare || moans)) same = true; // "too tiny, make em bigger"
    else if (remark(now, !p.hard)) same = true; // "lose the map, nobody looks at it"
    else if (bare && !p.hard && SELF.test(before[0]!)) same = false; // "i run the presses, quotes can go"
    else if (ASKS.test(now)) same = false;
    else if (p.hard) same = false;
    else if (front) same = false;
    else if (result) same = bare || (!had.result && OPEN.test(before[0]!) && !MODAL.test(now) && (p.and || !DROPPING.test(before[0]!))) || (!had.result && WANTING.test(before[0]!) && !MODAL.test(now) && !new RegExp(`(?:${SIZE}|${GONE})`, "i").test(now)); // "put the lots" + "the bids up top"
    else {
      // A name alone. It goes with what follows if that is still missing its names, as in "lose the map, reviews and stock to the top". Removing is never a guess.
      const rest = pieces.slice(i + 1), stop = rest.findIndex((q) => q.hard || FRONT.test(said(q)) || RESULT.test(said(q))), next = stop < 0 ? undefined : rest[stop]!;
      same = !((had.result || (DOING.test(before[0]!) && !p.and)) && next && !next.hard && !FRONT.test(said(next)));
    }
    if (same) group.push(p);
    else groups.push([p]);
  });
  let before = "";
  return groups.map((group) => {
    const said = text.slice(group[0]!.from, group.at(-1)!.to).trim(), verb = group[0]!.hard ? undefined : OPEN.exec(before)?.[0];
    // "put orders at the top and the map at the bottom": the second one needs the "put" too.
    const shared = verb && !FRONT.test(said) && !MODAL.test(said) && [PLACE, SIZE].some((end) => [before, said].every((t) => new RegExp(`\\s(?:${end})`, "i").test(t)));
    const whole = shared ? `${verb} ${said}` : said;
    before = whole;
    return { text: whole, units: apart(whole, joined) };
  });
}

/** "put the lots and the bids up top": "put the lots up top", "put the bids up top". */
function apart(clause: string, joined: (left: string, right: string) => boolean): string[] {
  const parts = piecesOf(clause, joined, true).map((p) => clause.slice(p.from, p.to)).filter((t, i) => !i || !remark(t));
  if (parts.length < 2 || CHANGING.test(clause)) return [clause];
  // The names end where the first ending starts. Everything after that is shared.
  const points = (t: string) => AT_ONCE.test(t) || NAMELESS.test(t), order = parts.findIndex((t, i) => i > 0 && points(t)), last = order > 0 ? order : parts.findIndex((t, i) => (i > 0 || !FRONT.test(t)) && RESULT.test(t)), names = last < 0 ? parts : parts.slice(0, last + 1), tail = last < 0 ? "" : parts.slice(last + 1).join(", ");
  const lead = LEAD.exec(parts[0]!)?.[0] ?? "";
  if (names.length < 2) return [clause];
  const final = names.at(-1)!, at = last < 0 ? -1 : final.search(ENDS), pointing = last >= 0 && points(final);
  // "show reviews and stock" is a list like any other. The model hears those well.
  if (last < 0 && (!lead || LOOKING.test(clause) || !(DOING.test(clause) || DROPPING.test(clause)))) return [clause];
  const things = pointing ? names.slice(0, -1) : [...names.slice(0, -1), at > 0 ? final.slice(0, at) : final];
  if (things.length < 2) return [clause];
  if (pointing) {
    // "quotes and sales are no use to me. take them off": "take quotes off", "take sales off".
    const bare = things.map((t) => { const named = t.replace(LEAD, ""), cut = named.search(ENDS); return (cut > 0 ? named.slice(0, cut) : named).replace(/^(?:so|and|but)\s+/i, "").trim(); });
    return bare.map((name) => (AT_ONCE.test(final) ? final.replace(new RegExp(`${POINTING.source}(?: both\\b)?`, "i"), () => name) : `${name} ${final}`));
  }
  const end = (at > 0 ? final.slice(at) : "") + (tail && `, ${tail}`);
  return things.map((t, i) => `${i ? `${lead} ` : ""}${t}${end}`.replace(/\b(?:both|all three|all(?= (?:go|come|be|leave|sit|move)\b))\s+/gi, "").trim());
}

/** Whether it says what to do, and not just with what. */
export const complete = (text: string): boolean => FRONT.test(text) || RESULT.test(text);
/** Whether it is only a greeting or thanks. */
export const chat = (text: string): boolean => CHAT.test(text.trim());
/** Whether it makes sense by itself. "low stock" needs the rest of the message: is it to be shown, or hidden? */
export const alone = (text: string): boolean => complete(text) || /^(?:who|what|which|where|when|how|is|are|do|does|did|have|has)/i.test(text.trim()) || text.trim().split(/\s+/).length > 3;

const SAID = {
  first: new RegExp("(?:to|at|on|near) (?:the )?(?:very |page |screen )*(?:top|start|front)\\b|\\b(?:up|on) top\\b|\\bfirst(?: (?:please|pls))?$|\\b(?:above|over|before) (?:all (?:of )?)?(?:the )?(?:rest|others|everything(?: else)?|all else)\\b", "i"),
  last: new RegExp("(?:to|at|on|near|down) (?:the )?(?:very |page |screen )*(?:bott?om|end)\\b|\\blast(?: (?:please|pls))?$|\\b(?:below|under|underneath|beneath|after) (?:all (?:of )?)?(?:the )?(?:rest|others|everything(?: else)?|all else)\\b", "i"),
  bigger: /\b(?:big+er|larger|wider|enlarge|expand|widen)\b(?! than)|\b(?:make|want|need|get|have|like)\b.*\b(?:huge|massive|enormous|giant|(?<!\b(?:so|too|that|as|how|less|this|not|be) )(?:big|large)(?! (?:order|spend|number|sale|cust)))\b|\btoo (?:small|tiny|little|narrow)\b/i,
  smaller: /\b(?:smaller|narrower|shrink|shrunk|half the size|hogging)\b(?! than)|\b(?:too|way too|kinda|pretty|that) (?:big|large|wide|huge|massive)\b|(?<!\b(?:make|want|need|have|like)\b.*)\b(?:so|really) (?:big|large|wide|huge|massive)\b|\bsize down\b/i,
};
const AWAY = new RegExp(`^${TELLS}${POLITE}(?:hide|remove|delete|ditch|lose|bin|chuck|scrap|dump|kill|axe|get rid of|drop|(?:do not|don't|don’t|dont|no longer) (?:need|want)|take\\b.*\\b(?:off|away|out|down))\\b|\\b(?:can|could|should|may) (?:just |now )?(?:go|leave|disappear)(?: (?:now|too|please|pls|thanks|away|completely))*$|\\sgone$`, "i");
/** The one thing they say in so many words should happen to a widget that is there. Undefined if they say none, or several. */
export function said(text: string): "first" | "last" | "bigger" | "smaller" | "remove" | undefined {
  const plain = text.trim().replace(/[.!?]+$/, ""), all = (Object.keys(SAID) as (keyof typeof SAID)[]).filter((k) => SAID[k].test(plain));
  // A question, "the newest first", or "it doesn't have to be that big".
  if (/^(?:who|what|which|where|when|why|how|is|are|did|do we|does)\b|\w(?:est|iest) (?:first|last|at|on)\b|\b(?:not|isnt|isn't|doesnt|doesn't|dont have|don't have|shouldnt|shouldn't|neednt|needn't) (?:have to |need to )?(?:be )?/i.test(plain)) return undefined;
  return all.length > 1 ? undefined : (all[0] ?? (AWAY.test(plain) ? "remove" : undefined));
}

/** "take them all off": only about what was just named. */
export const pointing = (text: string): boolean => new RegExp(POINTING.source, "i").test(text);
/** Whether these go to the top, where the last one placed ends up first. */
export const upward = (text: string): boolean => /\b(?:top|first|start|above everything)\b/i.test(text);
