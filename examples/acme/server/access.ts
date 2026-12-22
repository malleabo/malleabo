// Who may have what. This stays on the server.
import { defineAccess } from "@malleabo/core";
import { catalog } from "../src/catalog";

export interface User {
  id: string;
  role: "finance" | "warehouse";
}

export const access = defineAccess<User>(catalog, (user) => ({
  Stat: { metric: user.role === "finance" ? true : ["shipments", "returns"] },
  Invoices: user.role === "finance",
  Salaries: user.role === "finance",
}));
