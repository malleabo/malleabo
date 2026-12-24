# Changing the screen by asking

A user types "hide refunds and put low stock first". Malleabo works out which changes that means, and makes them.

## How it works

An app only allows so many changes: these widgets, these values, on this screen. So every request is a multiple-choice question.

1. **Code writes the questions** from your catalog, the user's screen and what they may have. "What should happen?" "Which of these widgets?" "Which one on the screen?"
2. **A decision model picks the answers**, each with a probability. It writes no text.
3. **Code turns the answers into edits.** If the model is sure, the change happens. If not, the user gets a few suggestions as buttons.

The model can't ask for a widget or value that doesn't exist, because it can only pick from the list. What a user may not have is never on the list.

## Set it up

[The guide](guide.md) shows the route and the page. In short: `createAskHandler` on your server, `httpAsk` in the browser, and `<AskBar ui={ui} />` or your own box.

**Several things at once.** "alarms can go, map and forecast to the top" is cut into three requests by code, and the model hears each one by itself, all at the same time. They are done in order, so "show reviews and make them bigger" works. What isn't clear is left out and named in `outcome.unsure`. This goes by English words.

**Optional: show changes while the user types.** `<AskBar ui={ui} live />` previews a change at each pause in typing, and saves it on Enter. Each pause is a request to the model, so it costs about three times as much. It is off by default.

## Outcomes

`ui.ask(text)` returns one of these. `AskBar` handles them all, and `says(outcome)` turns one into a sentence.

| `outcome.kind` | What happened | What to show |
| --- | --- | --- |
| `do` | Done and saved | `outcome.label`. If `outcome.unsure` is set, name the parts that weren't clear. |
| `ask` | Nothing yet | `outcome.options` as buttons. Each calls `ui.choose(option, text)`. |
| `same` | It was like that already | Say so |
| `cant` | Nothing | See `outcome.reason` |

| `reason` | Meaning |
| --- | --- |
| `missing` | Your app, or this user's part of it, doesn't have that |
| `absent` | They want something gone that isn't on their screen |
| `locked` | They may not change that, such as a [locked page](pages.md) |
| `no-room` | Two widgets can't be placed like that with their current widths, such as one above the other when both fit side by side |
| `off-topic` | Not something a screen can do, such as sending an email |

Before showing something, the model is asked one more question, apart from the others: would any of these widgets tell them what they ask? If not, `"refund order 1042"` comes back as `cant`. If one may still be of use, as in "why did sales drop", it comes back as `ask` with that widget as a button.

## Keep your key safe

The browser never talks to the model. It sends the request to your route, your server adds the key and asks the model, and only the resulting change goes back.

```mermaid
flowchart LR
  A["Browser: httpAsk, no key"] -->|request| B["Your route: createAskHandler, has the key"]
  B -->|questions and key| C["Decision model"]
  C -->|answers| B
  B -->|the change| A
```

- **Import models from `@malleabo/ai/server`, and only in server code.** In code for the browser, that import fails the build. If a page loads it anyway, it throws.
- **Keep the token in an environment variable of your server.** Don't start its name with `NEXT_PUBLIC_`, `VITE_` or `REACT_APP_`: those are copied into the page, where anyone can read them.
- **Give it as little power as you can.** For Clef, make a Cloudflare token with only the Workers AI permission. On Cloudflare, `clef(env.AI)` needs no token at all.
- **Limit requests per user with `allow`.** Hiding the key doesn't stop a signed-in user, or a script with their cookie, from calling your route all day at your cost:

```ts
createAskHandler({ catalog, user, decide, allow: async (user) => (await countToday(user)) <= 200 });
```

If a token does leak, delete it in the Cloudflare dashboard and make a new one.

## Choose a model

These come from `@malleabo/ai/server`, except `matchWords`, which comes from `@malleabo/ai`.

All of these answer the same questions, so switching is one line:

| Model | Call | Runs at | Price per million tokens |
| --- | --- | --- | --- |
| Clef-flash | `clefApi({ account, token })`, or `clef(env.AI)` on Cloudflare | Cloudflare | $0.038 |
| Jev | `jev({ key })` | TypeSafe | $0.042 |
| Gemini Decision 2 | `gemini({ key })` | Google | $0.10 |
| `matchWords` | `matchWords` | In your code | Free |
| Your own | [A function](#write-your-own) | Anywhere | |

`matchWords` isn't a model. It compares the request with the words in your catalog, so it misses what a model would get, and sometimes picks the wrong widget. Use it to build and test without an account, and don't tune your descriptions for it. Prices are from December 2026. One request uses about 1,700 tokens for an app with eight widgets, so 1,000 requests to Clef-flash cost about $0.07. Only Clef-flash has been measured. For Cloudflare you need an account ID and an API token that may use Workers AI.

For every request that reaches it, the model's company receives what the user types, and the names, descriptions and settings of the widgets offered to them. It never receives your data.

## Answer in the browser first

A small model can answer many requests right where the user is: no server, no cost, and nothing leaves the device. It knows less than a hosted model, so it only acts when it is sure, and passes on the rest.

```ts
import { httpAsk, loadSmall, smallFirst } from "@malleabo/ai";

const ask = smallFirst(loadSmall("/malleabo.bin"), httpAsk("/api/ask"));
```

Copy `model.bin` from `@malleabo/small` to your public folder as `malleabo.bin`. It is 13 MB, so load it when you need it, not with the page. Then pass `ask` to `useMalleabo` as usual. While it loads, requests go to your route.

| 120 requests for three apps it had never seen | |
| --- | --- |
| Done in the browser | 65 of the 93 that could be done |
| Done wrong | 2 |
| Passed on | 53 |
| Time | About 45 ms on a desktop computer. Phones haven't been measured. |

- **It always passes on** pages, placing one widget by another, and settings that aren't called by their exact name.
- **Widgets, pages and settings called by name need no model at all**: "hide the world map", "dark mode". This works with any `ask`.
- **Trained on your own app, it does much more.** The `model` repo has the code. The demo's model does.
- Access rules hold: it is only offered what this user may have, and your server still checks every save.
- `model.bin` carries its own limit for how sure to be, so `limits` doesn't apply to it.

All of these requests were written by AI, so expect real users to do worse. It only knows English.

Without React, use `trySmall(request, model)`: it returns an outcome, or `null` to pass it on. Call `readAhead({ catalog, tree }, model)` once after loading, or the first request takes a second or two.

## How sure is sure

Each option gets a probability. `limits` decides what to do with the best one:

| Best option | What happens | Default |
| --- | --- | --- |
| At least `limits.act` | It is done | 0.37 |
| At least `limits.ask` | It is offered as a suggestion | 0.15 |
| Less | `cant` | |

0.37 looks low, but it is spread over dozens of options and several questions. It came from tests with Clef-flash. If two widgets on the screen fit about as well, the user is asked which one, whatever the limits are. Raise `act` if a wrong change would be a nuisance, and test the limits again if you use another model.

## Describe widgets well

The model goes by your words, so this matters more than anything else. Say what someone would look here for.

```ts
Stat: malleable(Stat, {
  name: "Key number",
  about: "One big number, compared with last month",
  props: { metric: ["revenue", "aov"] },
  meanings: { metric: {
    revenue: "Money coming in, sales",
    aov: "How much people spend per order",
  } },
  sizes: ["s"],
}),
```

- **List a widget's most telling prop first**, such as `metric` or `status`. Each of its values becomes an option of its own.
- **Put what a value shows in `meanings`, not in `about`.** `about` is sent for everyone who may have the widget. If it says "revenue", the model sees that word even for users who may not have revenue. Meanings are only sent for values the user may have.

## Settings for the whole page

```ts
settings: {
  theme: { about: "color theme", values: ["light", "dark"] },
  period: { about: "time period", values: ["30 days", "7 days", "90 days"] },
}
```

"Make it dark" now works, and so does "visits, last 90 days". Read the choices from `ui.tree.settings` and do with them what you like. They aren't covered by access rules.

## Write your own

A `Decider` takes a state and some questions, and answers each question:

```ts
import type { Decider } from "@malleabo/ai";

const decide: Decider = async (state, questions) => {
  // state:     { app: "Dashboard of a shop", request: "hide refunds" }
  // questions: { intent: { type: "choice", instructions: "What should happen...", criteria: { show: "...", remove: "..." } },
  //              several: { type: "noul", instructions: "Does the user ask for two or more..." } }
  return {
    intent: { type: "choice", choice: "remove", probabilities: { remove: 0.9, show: 0.1 } },
    several: { type: "noul", noul: 0.05 },
  };
};
```

- `choice`: pick one of the `criteria`, and give a probability for each. Options in brackets, such as `(unsaid)`, mean "none of these".
- `noul`: how likely the answer is yes, from 0 to 1.
- Answer every question. `readAnswers(reply, questions)` from `@malleabo/ai/server` checks a reply for you.

## The request itself

`httpAsk` sends this to your route. You need it to test with `curl`, or to write the route in another language:

```http
POST /api/ask
Content-Type: application/json

{ "text": "hide refunds", "deltas": [], "last": [], "version": 1 }
```

| Field | What it is |
| --- | --- |
| `text` | What the user typed, up to 500 characters |
| `deltas` | Their saved edits, as `GET /api/malleabo` returns them |
| `last` | Ids of the widgets the last change touched, so "make that bigger" works. May be empty. |
| `version` | Your catalog's `version` |
| `page` | The page they are on. Only if your app has [pages](pages.md). |

The answer is an [outcome](#outcomes), such as `{ "kind": "do", "label": "Remove refunds", "ops": [...], "p": 0.8 }`. The route saves nothing. Errors are `{ "error": "..." }`: 400 for a bad request, 401 when signed out, 422 if `version` is out of date, 429 when `allow` says no, and 502 if the model fails.

## Places

"Reviews first" and "move the map to the bottom" move a widget along the page. "Put revenue next to the map", "orders below the chart" and "swap the map and the reviews" place it by another one. If there is no room on that row, both move to where they fit side by side. This goes by the 12 columns of a wide screen, so it can look different on a phone.

## Sizes

"Expand the orders tile" and "make it smaller" go one step, among the `sizes` you gave the widget. "Full width", "half the row" and "as small as possible" go straight there. If a widget should be able to fill the row, include `"l"` in its sizes.

## Limits

- It can't fill in free text, such as a title.
- It handles up to four changes in one request.
- It has been tested in English only.
