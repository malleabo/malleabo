# Malleabo handoff

Read this and `README.md` before changing anything. Owner: Andrew (GitHub `ethereumdegen`). Domain: malleabo.com.

## What this is

An open source kit for apps that each user reshapes by asking. A developer lists widgets in a catalog. A user's changes are saved as JSON deltas and replayed over the app's own screen, so they survive releases. The planned business is a hosted service around the free kit.

The website, docs and demo live in the `website` repo, checked out next to this one. It carries a copy of the built core: after changing `packages/core` or `packages/ai`, run `npm run sync` there.

## Commands

```sh
npm ci
npm run build
npm test         # the Postgres test runs on PGlite, so no database is needed
```

## Rules to keep

1. Store deltas, never the finished tree. `resolve()` is pure.
2. Ops target widget ids, never array positions.
3. The catalog is the boundary. Unknown widgets, props and values are refused, and a request with one bad op changes nothing.
4. An op that no longer fits is reported as a conflict, never dropped silently.
5. A server takes the user from the session. `createHandler` also validates every delta. Backends in other languages may skip that for personal screens, because `resolve()` checks every op again on load, but not once setups are shared. Hiding a widget is not access control.
6. `core` has no dependencies and no framework code.
7. A save names the newest delta it was based on (`seen`), never a count. After an undo on another device, counts can match while the history differs.
8. `docs/save-api.md` describes what `httpStore` sends and expects. Change them together.
9. Access fails closed: a missing, unknown or odd grant allows less, never more. The manifest is for a good experience; `allows()` in the data endpoint is the lock.
10. A restricted catalog replays edits on the full one and hides the rest at the end, so an edit placed next to a hidden widget still works.
11. The model only picks from options that code wrote. Never let it write ops, ids or values.
12. Context sent to the model pulls its answer. The last change and the current page are only mentioned when the user points ("it", "this page"), because they used to stand in for what the user named.
13. Settings, pills and side widgets belong to the whole app, the rest to one page. `changesPage` decides which.
14. `examples/acme` is the code in `docs/guide.md`. Change them together.
15. Changing a question in `packages/ai` changes accuracy, also of the small model, which was trained on the same option texts. Measure with `bench.js` in the `model` repo: tune on `dev`, and look at `test` once at the end.

## Decided

- Edits can be saved in the browser or on a server, chosen with the `store` setting.
- The server decides what each user may have, and sends a manifest that the screen and the questions follow. This part is in the free kit.
- First customer: B2B SaaS dashboards, not shopper-facing stores.
- New apps can start from a blank search box. Existing apps start from their current screen (`catalog.base`).
- Users will be able to share setups within a team. This needs roles and is not built.
- The AI does not write new widgets in v1.
- Requests are answered by a hosted decision model ("System One": Clef, Jev, Gemini Decision). Code writes the questions from the catalog and turns the answers into ops. The earlier design, with a model embedded in the page, is tagged `embedded-model`.

## Proposed, not confirmed by Andrew

- MIT license (already in `LICENSE`).
- Add `cloud` (private) and `.github` repos to the GitHub org. Make `malleabo` public once the npm packages install cleanly.
- DCO sign-off, protected `main`, npm publishing from GitHub Actions.
- Paid features: release checks across all users, demand insights, team controls, AI gateway, a small model trained on each customer's app (the general one is free).

## Known gaps

- The questions scored 97% on development apps. The release test in `model` (`final.js`) has the latest scores.
- That release test still fails (23 December): too many wrong answers in the shop and the demo, and pages are at 73%. `RESEARCH.md` in `model`, section 10, has the numbers.
- `clauses.ts` and `beyond.ts` go by English words.
- Only Clef-flash has been measured. `jev` and `gemini` follow their documentation but have never been called.
- The small model (`packages/small`, `small.ts`) was tested on requests written by AI, on desktop only. Its weights come from `small/` in the `model` repo.
- `@malleabo/ai/server` must stay out of browser builds. Its `browser` export has no exports on purpose, and `packages/ai/test/bundles.mjs` checks that such a build fails.
- Nothing is on npm, and packages have no README of their own.
- Availability of the npm scope and trademark is not confirmed.

## Suggested order

1. Deploy the `website` repo to malleabo.com.
2. A real React example app.
3. Package READMEs, then publish 0.1.0.
4. Shared page state, such as one date range that every widget follows.
5. Data limits and caching for screens with many widgets.
6. Catalog search, so large apps send the model about ten widgets and not all of them.
7. `malleabo scan`, which drafts `malleable()` wrappers from prop types.
8. Org and device layers in the hook, then team sharing with roles.
