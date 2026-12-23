/**
 * Spots what no screen can do: a job in the business ("refund order 1042"), and a reason, advice or a prediction ("why
 * did sales drop"). The model hears most of these, but the same words often name a widget, so on its own it is too eager.
 * English only.
 */

const OPENING = "^(?:(?:hey|hi|ok|okay|so|and|but|also|please|pls|plz|just|now|then|can|could|would|will|you|we|i|need to|want to|have to|gotta|like to|i'd|id|go|quickly)\\s+)*";
const WHOM = "(?:to |the |a |an |my |our |this |that |these |those |all |every |\\d+ |#|(?:orders?|invoices?|bookings?|customers?|numbers?) #?\\d|him\\b|her\\b|them\\b|it\\b|us\\b|everyone\\b|mr|mrs|ms|dr )";
/** Verbs that are a job whatever follows, and ones that are also nouns, which need someone or something after them. */
const JOB = new RegExp(`${OPENING}(?:(?:send me|e?mail|send|phone|ring|pay|refund|cancel|print(?: out| off)?|export|download|book|reserve|ship|deliver|dispatch|write|draft|reply to|publish|buy|sell|charge|invoice|remind|notify|tell|ask|hire|fire|call|text|message|assign|approve|reject|upload|sign|schedule|reschedule|renew|chase|log|pause|resume|hold) ${WHOM}|(?:re)?order (?:\\d+ (?:more|of|x|extra|boxes|bags|kilos?|kg|packs)|more|some|another|in|us|extra)\\b|(?:shut down|switch off|turn off|stop|restart|reboot|reset|unlock|lock) (?:the |all |a |my |our |[a-z]*\\d)|(?:download|export|print|save)(?: it| this| that| them)?(?: as| to| in| for|$)|translate|calculate|set up a|put (?:in|through) an? (?:order|request)|mark .+ as)`, "i");
/** "how do i see the orders" is a request like any other. */
const LOOK = "(?!see|find|view|check|look|get to|open|show|add|hide|remove|move|change)";
const REASON = new RegExp(`${OPENING}(?:why|how come|what(?:'s| is| was)? (?:caus(?:ed|ing|es)|made|behind|the reason)|explain|should (?:i|we)|shall (?:i|we)|(?:is|was) it (?:ok|okay|worth|safe|legal|a good|a bad|wise|normal|better)|what (?:should|can|could|do you think|if|would happen)|how (?:can|could|should|do|would) (?:i|we|you) ${LOOK}|how to |any (?:tips|advice|ideas|suggestions)|do you (?:think|reckon)|are we (?:going to|gonna)|will (?:i|we|it|the|our|my|this)|(?:predict|forecast|guess|recommend|suggest)\\b)|\\b(?:what do you (?:think|reckon|suggest)|should (?:i|we)|your opinion|any (?:tips|advice|ideas))\\b|^(?:what|how (?:much|many)) .*\\b(?:will|would)\\b.*\\bbe\\b`, "i");

/** "want to send my best customers a card, who are they" */
const ASKS = /[,.;!?]\s*(?:so |and |but )?(?:who|whos|what|whats|which|where|when|how (?:much|many|is|are|have|has|did)|show|list|have we|do we|is|are)\b/i;

/** `job`: to be done somewhere else. `why`: something to be explained, advised or predicted. */
export const beyond = (text: string): "job" | "why" | undefined => (REASON.test(text.trim()) ? "why" : JOB.test(text.trim()) && !ASKS.test(text) ? "job" : undefined);
