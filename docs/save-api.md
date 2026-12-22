# The save API

What a backend needs so that `httpStore(url)` can keep each user's edits on it. Any language works. In JavaScript or TypeScript, `createHandler` from `@malleabo/core/http` already does all of this.

You don't need it if edits are saved in the browser with `browserStore()`.

## The data

Each user has an ordered list of deltas. A delta is one saved change:

```json
{
  "id": "0b8f6c1e-6f0e-4d0c-9a53-0d7a4f1f2b11",
  "base": 1,
  "why": "Show low stock",
  "page": "orders",
  "ops": [{ "op": "insert", "id": "low-stock", "type": "LowStock" }],
  "off": false
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | text, up to 64 characters | Made by the browser. Unique within one user's list. |
| `base` | whole number | The catalog version it was written for |
| `why` | text | A short label for the user's history. Keep the first 90 characters. |
| `page` | text, optional | The page it was made on. Only sent if the app has pages. Return it as you got it. |
| `ops` | list, up to 100 | Store it as it is. Your backend never needs to look inside. |
| `off` | true or false | Switched off by the user. Missing means false. |

## The requests

All four go to the same URL. Bodies and responses are JSON.

| Method | Body | What to do | Response |
| --- | --- | --- | --- |
| `GET` | none | Return the user's list, oldest first | `200` and a list of deltas, `[]` if there are none |
| `POST` | `{ "delta": {...}, "seen": "..." }` | Add the delta to the end, if `seen` is up to date | `200`, or `409` |
| `PATCH` | `{ "id": "...", "off": true }` | Set `off` on that delta. Do nothing if it isn't there. | `200` |
| `DELETE` | none | Remove the newest delta. Do nothing if the list is empty. | `200` |

A successful `POST`, `PATCH` or `DELETE` may return any JSON, such as `{ "ok": true }`.

### `seen` stops devices overwriting each other

`seen` is the `id` of the newest delta the browser knew about, or `null` if it knew of none. Compare it with the newest one you have:

- The same: save the delta.
- Different: another device or tab saved first. Save nothing and return `409`. The browser then loads the list again.

Compare and save in one step, such as a transaction or a single SQL statement. Otherwise two saves at the same moment can both pass. Don't compare counts instead: after an undo on another device, the count can match while the list differs.

## Errors

Return `{ "error": "A sentence for the user" }` with one of these:

| Status | When |
| --- | --- |
| `400` | The body isn't valid JSON, or fields are missing or of the wrong type |
| `401` | Nobody is signed in |
| `409` | `seen` is out of date, or the delta's `id` is already used |
| `413` | The body is too large |
| `415` | A `POST` or `PATCH` isn't `application/json` |
| `422` | The change isn't allowed. Only if you check the catalog, see below. |

## Rules

1. **Take the user from your login session.** Never from the URL or the body.
2. **Limit the body to about 64 KB.**
3. **Check the field types in the table above,** above all that `ops` is a list. The browser relies on it.
4. **Require `application/json` on `POST` and `PATCH`,** and don't allow other origins through CORS. This stops other websites from saving edits for your users.
5. **Send `Cache-Control: no-store`,** so a stale list is never reused.

## Do I have to check the ops?

Not for personal screens. The browser checks every op against your catalog each time it loads, and sets aside any that don't fit. A bad op can only affect the screen of the user who saved it.

Do check them if one person's edits can appear on another person's screen.

Neither changes who may see what. **Your data endpoints must check permissions themselves.** Hiding a widget is not access control.

## Different access for different users

If users may have different widgets, also answer `GET` with `?access=1` in the URL. Return that user's manifest, described in [access.md](access.md). Without access rules, return `404`.

## A table that works

```sql
create table malleabo_deltas (
  app text not null,
  user_id text not null,
  seq integer not null,
  id text not null,
  base integer not null,
  why text not null,
  page text,
  ops jsonb not null,
  off boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (app, user_id, seq),
  unique (app, user_id, id)
);
```

This Postgres statement compares `seen` and saves in one step. It returns a row if it saved, and none if you should answer `409`:

```sql
insert into malleabo_deltas (app, user_id, seq, id, base, why, ops, page)
select $1::text, $2::text, coalesce(max(seq) + 1, 0), $4::text, $5::integer, $6::text, $7::jsonb, $8::text
from malleabo_deltas where app = $1 and user_id = $2
having (array_agg(id order by seq desc))[1] is not distinct from $3::text
on conflict do nothing returning seq;
-- $1 app, $2 user, $3 seen, $4 id, $5 base, $6 why, $7 ops, $8 page or null
```

## Sign-in without cookies

`httpStore` sends cookies to your own origin. To send a token instead, pass your own `fetch`:

```ts
const store = httpStore("/api/malleabo", (url, init) =>
  fetch(url, { ...init, headers: { ...init?.headers, authorization: `Bearer ${getToken()}` } }),
);
```
