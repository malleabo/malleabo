# @malleabo/postgres

Persistent storage for [Malleabo](https://github.com/malleabo/malleabo) deltas. It works with a `pg` pool or client, or with PGlite.

```sh
npm install @malleabo/postgres @malleabo/core pg
```

```ts
import { Pool } from "pg";
import { postgresStore, schema } from "@malleabo/postgres";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await pool.query(schema); // Run once in your migrations, not per request.
export const store = postgresStore(pool);
```

Pass `store` to `createHandler` from `@malleabo/core/http`. Read the user ID from the server session, never from the request body. If two devices try to save against the same history, the stale write is rejected rather than overwriting the other device's edits.

`allUsers(pool, app)` returns saved edits for checking a new catalog with `checkRelease`. See the [save API](https://github.com/malleabo/malleabo/blob/main/docs/save-api.md).
