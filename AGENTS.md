# Malleabo handoff

Read this and `README.md` before changing anything. Owner: Andrew (GitHub `ethereumdegen`). Domain: malleabo.com.

## What this is

An open source kit for apps that each user reshapes by asking. A developer lists widgets in a catalog. A user's changes are saved as JSON deltas and replayed over the app's own screen, so they survive releases. The planned business is a hosted service around the free kit.

The website, docs and demo live in the `website` repo, checked out next to this one. It carries a copy of the built core: after changing `packages/core`, run `npm run sync-core` there.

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
5. The server takes the user from the session and validates every delta again. Hiding a widget is not access control.
6. `core` has no dependencies and no framework code.
7. A save names the newest delta it was based on (`seen`), never a count. After an undo on another device, counts can match while the history differs.

## Decided

- First customer: B2B SaaS dashboards, not shopper-facing stores.
- New apps can start from a blank search box. Existing apps start from their current screen (`catalog.base`).
- Users will be able to share setups within a team. This needs roles and is not built.
- The AI does not write new widgets in v1.
- Small local model first, large model only when it isn't sure.

## Proposed, not confirmed by Andrew

- MIT license (already in `LICENSE`).
- GitHub org `malleabo` with `malleabo` (public), `cloud` (private) and `.github`. Repo private until the npm packages install cleanly.
- DCO sign-off, protected `main`, npm publishing from GitHub Actions.
- Paid features: release checks across all users, demand insights, team controls, AI gateway, a small model trained from each customer's catalog.

## Known gaps

- Nothing is on npm. `package.json` files have no `repository` field, and packages have no README of their own.
- No remote yet, so the CI workflow hasn't run.
- Availability of the GitHub org, npm scope and trademark is not confirmed.

## Suggested order

1. Push both repos to private remotes and check CI.
2. Deploy the `website` repo to malleabo.com.
3. A real React example app.
4. Package READMEs and `repository` fields, then publish 0.1.0.
5. Shared page state, such as one date range that every widget follows.
6. Data limits and caching for screens with many widgets.
7. Catalog search, so large apps send the model about ten widgets and not all of them.
8. `malleabo scan`, which drafts `malleable()` wrappers from prop types.
9. Org and device layers in the hook, then team sharing with roles.
