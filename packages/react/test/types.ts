/** Compiled by `npm run check`, never run: what TypeScript must accept and refuse in `malleable`. */
import type { ComponentType } from "react";
import { malleable } from "../src/index.js";

declare const Stat: ComponentType<{ metric: "revenue" | "orders"; days?: 7 | 30; bars?: boolean; limit: number; storeId: string }>;

malleable(Stat, { about: "x", sizes: ["s"], props: { metric: ["revenue", "orders"], days: [7, 30], bars: [true, false], limit: { min: 1, max: 9 } }, meanings: { metric: { revenue: "Money coming in" } }, fixed: ["storeId"] });
// @ts-expect-error: not one of the prop's values
malleable(Stat, { about: "x", sizes: ["s"], props: { metric: ["revenu"] } });
// @ts-expect-error: no such prop
malleable(Stat, { about: "x", sizes: ["s"], props: { metrics: ["revenue"] } });
