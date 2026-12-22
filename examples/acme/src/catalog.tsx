// What users may put on their screen, and what they may change about it. The browser and the server both use this.
import { catalogFrom, malleable } from "@malleabo/react";
import { Invoices, Salaries, Stat } from "./widgets";

export const { catalog, components } = catalogFrom(
  {
    version: 1,
    // Today's screen. Everyone starts here.
    base: [
      { id: "revenue", type: "Stat", size: "s", props: { metric: "revenue" } },
      { id: "shipments", type: "Stat", size: "s", props: { metric: "shipments" } },
      { id: "invoices", type: "Invoices", size: "m" },
      { id: "salaries", type: "Salaries", size: "m" },
    ],
    // Choices for the whole page. The first is the default.
    settings: { theme: { about: "color theme", values: ["light", "dark"] } },
  },
  {
    Stat: malleable(Stat, {
      name: "Number",
      about: "One headline number",
      sizes: ["s", "m"],
      props: { metric: ["revenue", "shipments", "returns"] }, // users may change this
      meanings: { metric: { revenue: "Money coming in", shipments: "Orders sent out", returns: "Orders sent back" } },
      fixed: ["currency"], // only the app sets this
    }),
    Invoices: malleable(Invoices, {
      about: "Bills sent to customers, and who still owes money",
      sizes: ["m", "l"],
      props: { status: ["all", "paid", "overdue"] },
    }),
    Salaries: malleable(Salaries, { about: "What each employee is paid", sizes: ["m"] }),
  },
);
