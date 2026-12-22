import { StaleError, type Delta, type DeltaStore, type Key } from "@malleabo/core";

/** Matches a `pg` Pool or Client, and PGlite. */
export interface Queryable {
  query(sql: string, params?: any[]): Promise<{ rows: any[] }>;
}

/** Run once, or copy into your own migrations. */
export const schema = `create table if not exists malleabo_deltas (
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
)`;

const toDelta = (r: any): Delta => ({ id: r.id, base: r.base, why: r.why, ...(r.page !== null && { page: r.page }), ops: r.ops, off: r.off });

export function postgresStore(db: Queryable): DeltaStore {
  return {
    async list({ app, user }) {
      const { rows } = await db.query("select * from malleabo_deltas where app = $1 and user_id = $2 order by seq", [app, user]);
      return rows.map(toDelta);
    },
    async append({ app, user }, d, seen) {
      // Two devices saving at once pick the same seq, so the primary key lets only one through.
      const { rows } = await db.query(
        `insert into malleabo_deltas (app, user_id, seq, id, base, why, ops, page)
         select $1::text, $2::text, coalesce(max(seq) + 1, 0), $4::text, $5::integer, $6::text, $7::jsonb, $8::text
         from malleabo_deltas where app = $1 and user_id = $2
         having (array_agg(id order by seq desc))[1] is not distinct from $3::text
         on conflict do nothing returning seq`,
        [app, user, seen, d.id, d.base, d.why, JSON.stringify(d.ops), d.page ?? null],
      );
      if (!rows.length) throw new StaleError();
    },
    async setOff({ app, user }, id, off) {
      await db.query("update malleabo_deltas set off = $4 where app = $1 and user_id = $2 and id = $3", [app, user, id, off]);
    },
    async undo({ app, user }) {
      await db.query(
        `delete from malleabo_deltas where app = $1 and user_id = $2
         and seq = (select max(seq) from malleabo_deltas where app = $1 and user_id = $2)`,
        [app, user],
      );
    },
  };
}

/** Every user's deltas for one app, to feed checkRelease before a deploy. */
export async function allUsers(db: Queryable, app: string): Promise<{ user: Key["user"]; deltas: Delta[] }[]> {
  const { rows } = await db.query("select * from malleabo_deltas where app = $1 order by user_id, seq", [app]);
  const users = new Map<string, Delta[]>();
  for (const r of rows) users.set(r.user_id, [...(users.get(r.user_id) ?? []), toDelta(r)]);
  return [...users].map(([user, deltas]) => ({ user, deltas }));
}
