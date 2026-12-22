# Changing the screen by asking

A user types "hide refunds and put low stock first". Malleabo works out which changes that means, and makes them.

## How it works

An app only allows so many changes: these widgets, these values, on this screen. So every request is a multiple-choice question.

1. **Code writes the questions** from your catalog, the user's screen and what they may have. "What should happen?" "Which of these widgets?" "Which one on the screen?"
2. **A decision model picks the answers**, each with a probability. It writes no text.
3. **Code turns the answers into edits.** If the model is sure, the change happens. If not, the user gets a few suggestions as buttons.

The model can't ask for a widget or value that doesn't exist, because it can only pick from the list. What a user may not have is never on the list.

## Set it up

On your server:

```ts
// app/api/ask/route.ts
import { clefApi, createAskHandler } from "@malleabo/ai";

const handle = createAskHandler({
  catalog,
  about: "Dashboard of an online shop",
  decide: clefApi({ account: process.env.CF_ACCOUNT!, token: process.env.CF_TOKEN! }),
  user: async (request) => (await getSession(request))?.userId ?? null,
  access: async (request) => access.manifest(await getUser(request)), // if you use access rules
});
export { handle as POST };
```

In the browser:

```tsx
const ask = httpAsk("/api/ask"); // create it once, like the store

const ui = useMalleabo({ catalog, store, ask, app: "shop", user });
const outcome = await ui.ask(text);
```

`ui.ask` makes and saves the change when it is clear. Show the user the outcome:

| `outcome.kind` | What happened | What to show |
| --- | --- | --- |
| `do` | Done and saved | `outcome.label`. If `outcome.unsure` is set, name the parts that weren't clear. |
| `ask` | Nothing yet | `outcome.options` as buttons. Each calls `ui.choose(option, text)`. |
| `same` | It was like that already | Say so |
| `cant` | Nothing | `missing`: your app doesn't have it. `off-topic`: not something a screen can do. |

## Choose a model

All of these answer the same questions, so switching is one line:

| Model | Call | Runs at | Price per million tokens |
| --- | --- | --- | --- |
| Clef-flash | `clefApi({ account, token })`, or `clef(env.AI)` on Cloudflare | Cloudflare | $0.038 |
| Jev | `jev({ key })` | TypeSafe | $0.042 |
| Gemini Decision 2 | `gemini({ key })` | Google | $0.10 |
| Your own | Any function of type `Decider` | Anywhere | |

Prices are from December 2026. One request uses about 1,700 tokens for an app with eight widgets, so 1,000 requests to Clef-flash cost about $0.07. Only Clef-flash has been measured. The confidence limits are set for it, so test them before you use another model, and pass your own as `limits`.

The model's company receives what the user types, and the names, descriptions and settings of the widgets offered to them. It never receives your data.

## Describe widgets well

The model goes by your words, so `about` matters more than anything else. Say what someone would look here for:

- Weak: "One big number"
- Good: "One number: money coming in, how many orders, visitors, or the share of visitors who buy"

List a widget's most telling prop first, such as `metric` or `status`. Each of its values becomes a choice of its own.

## Limits

- It can't fill in free text, such as a title.
- It handles up to four changes in one request.
- A move and a filter in one phrase ("unpaid orders at the top") only does the move.
