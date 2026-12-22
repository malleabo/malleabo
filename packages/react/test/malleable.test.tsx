import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { memoryStore, propose, resolve } from "@malleabo/core";
import { catalogFrom, malleable, Surface, useMalleabo } from "../src/index.js";

/* Widgets as a shop might already have them: plain components that know nothing about Malleabo. */
function RevenueChart({ days, storeId }: { days: 7 | 30 | 90; storeId: string }) {
  return <i>{`revenue ${storeId} ${days}`}</i>;
}
function OrdersTable({ status }: { status: "all" | "unfulfilled" }) {
  return <i>{`orders ${status}`}</i>;
}

const { catalog, components } = catalogFrom(
  { version: 1, base: [{ id: "revenue", type: "RevenueChart", size: "l" }, { id: "orders", type: "OrdersTable" }] },
  {
    RevenueChart: malleable(RevenueChart, { about: "Revenue per day", sizes: ["m", "l"], props: { days: [7, 30, 90] }, defaults: { days: 30 }, fixed: ["storeId"] }),
    OrdersTable: malleable(OrdersTable, { about: "Orders", sizes: ["m"], props: { status: ["all", "unfulfilled"] } }),
  },
);
const app = { storeId: "s1", secret: "nope" };
const html = (deltas: Parameters<typeof resolve>[1]) => renderToStaticMarkup(<Surface tree={resolve(catalog, deltas).tree} components={components} app={app} />);

it("day one is the app's own screen, with app props filled in", () => {
  expect(html([])).toMatch(/revenue s1 30.*orders all/);
});

it("an edit changes only what was allowed", () => {
  const ops = [{ op: "set" as const, id: "orders", prop: "status", value: "unfulfilled" }, { op: "move" as const, id: "orders", after: "start" }];
  expect(html([{ id: "a", base: 1, why: "Orders to ship first", ops }])).toMatch(/orders unfulfilled.*revenue s1 30/);
  expect(() => propose(catalog, [], [{ op: "set", id: "revenue", prop: "storeId", value: "s2" }])).toThrow(/no prop "storeId"/);
  expect(JSON.stringify(catalog)).not.toContain("storeId");
});

it("refuses a prop that is both fixed and editable", () => {
  expect(() => malleable(RevenueChart, { about: "x", sizes: ["m"], props: { days: [7] }, fixed: ["days"] })).toThrow(/both/);
});

it("the hook shows the base UI while loading and when switched off", () => {
  const store = memoryStore();
  const Page = ({ enabled }: { enabled: boolean }) => {
    const ui = useMalleabo({ catalog, store, app: "shop", user: "ana", enabled });
    return <Surface tree={ui.tree} components={components} app={app} />;
  };
  expect(renderToStaticMarkup(<Page enabled />)).toContain("revenue s1 30");
  expect(renderToStaticMarkup(<Page enabled={false} />)).toContain("revenue s1 30");
});

it("leaves an optional prop out when its default is undefined", () => {
  const Visits = (_: { room?: 1 | 2 }) => null;
  const start = (defaults?: { room?: 1 | 2 }) => catalogFrom({ version: 1, base: [{ id: "v", type: "Visits" }] }, { Visits: malleable(Visits, { about: "Visits", sizes: ["s"], props: { room: [1, 2] }, defaults }) }).catalog.base!.nodes[0]!.props;
  expect(start()).toEqual({ room: 1 });
  expect(start({ room: undefined })).toEqual({});
});
