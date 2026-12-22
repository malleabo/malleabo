import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Surface } from "../src/index.js";

it("draws known widgets in order and labels unknown ones", () => {
  const html = renderToStaticMarkup(
    <Surface
      tree={{ density: "compact", nodes: [
        { id: "b", type: "Kpi", size: "s", props: { metric: "orders" } },
        { id: "a", type: "Gone", size: "l", props: {} },
      ] }}
      components={{ Kpi: ({ metric }: { metric: string }) => <b>{metric}</b> }}
    />,
  );
  expect(html).toContain("<b>orders</b>");
  expect(html).toContain("span 3");
  expect(html).toContain("No component for Gone");
});
