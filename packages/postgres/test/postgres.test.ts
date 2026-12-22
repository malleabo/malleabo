import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { StaleError, type Delta } from "@malleabo/core";
import { allUsers, postgresStore, schema } from "../src/index.js";

const delta = (id: string): Delta => ({ id, base: 1, why: id, ops: [{ op: "density", value: "compact" }] });

it("stores, orders, toggles and undoes deltas per user", async () => {
  const db = new PGlite();
  await db.query(schema);
  const store = postgresStore(db), ana = { app: "shop", user: "ana" }, bo = { app: "shop", user: "bo" };
  await store.append(ana, delta("one"), null);
  await store.append(ana, delta("two"), "one");
  await store.append(bo, { ...delta("one"), page: "orders" }, null);
  expect((await store.list(bo))[0]!.page).toBe("orders");
  expect((await store.list(ana))[0]).not.toHaveProperty("page");
  await expect(store.append(ana, delta("late"), "one")).rejects.toThrow(StaleError);
  await expect(store.append(ana, delta("late"), null)).rejects.toThrow(StaleError);

  await store.setOff(ana, "one", true);
  expect((await store.list(ana)).map((d) => [d.id, d.off])).toEqual([["one", true], ["two", false]]);
  expect((await store.list(ana))[0]!.ops).toEqual([{ op: "density", value: "compact" }]);
  expect((await allUsers(db, "shop")).map((u) => [u.user, u.deltas.length])).toEqual([["ana", 2], ["bo", 1]]);

  await store.undo(ana);
  await store.append(ana, delta("three"), "one");
  expect((await store.list(ana)).map((d) => d.id)).toEqual(["one", "three"]);
  // A device that still has "two" sees the same count but a different history.
  await expect(store.append(ana, delta("late"), "two")).rejects.toThrow(StaleError);
}, 30_000);
