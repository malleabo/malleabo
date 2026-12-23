import { expect, it } from "vitest";
import { clausesOf } from "../src/clauses.js";

const cut = (text: string, joined?: (left: string, right: string) => boolean) => clausesOf(text, joined).flatMap((c) => c.units);

it("cuts a message at sentences, commas and joining words", () => {
  expect(cut("Alarms can go. Make the map bigger, then put stock at the bottom")).toEqual(["Alarms can go", "Make the map bigger", "put stock at the bottom"]);
  expect(cut("alarms right at the top and maintenance down the bottom")).toEqual(["alarms right at the top", "maintenance down the bottom"]);
  expect(cut("how much flour is left? also drop the vans")).toEqual(["how much flour is left", "drop the vans"]);
});

it("gives every name the action they share", () => {
  expect(cut("get rid of the map, the reviews and the goal")).toEqual(["get rid of the map", "get rid of the reviews", "get rid of the goal"]);
  expect(cut("the map and reviews can both go")).toEqual(["the map can go", "reviews can go"]);
  expect(cut("put the lots and the bids up top")).toEqual(["put the lots up top", "put the bids up top"]);
  expect(cut("lose the goal, map and stock to the bottom")).toEqual(["lose the goal", "map to the bottom", "stock to the bottom"]);
});

it("puts the name in place of \"them\"", () => {
  expect(cut("wind and tides are both too tiny, make em bigger")).toEqual(["make wind bigger", "make tides bigger"]);
  expect(cut("quotes and sales are no use to me. take them off")).toEqual(["take quotes off", "take sales off"]);
});

it("leaves one request in one piece", () => {
  for (const text of ["profits and losses", "make the high and low tides bigger", "show top products and low stock", "swap the map and the reviews", "the calendar is eating half my screen, cut it down", "lose the map, nobody looks at it", "make it dark and compact"]) expect(cut(text)).toEqual([text]);
  expect(cut("drop the cakes and pies", (a, b) => a.endsWith("cakes") && b.startsWith("pies"))).toEqual(["drop the cakes and pies"]);
});

it("skips small talk", () => {
  expect(cut("Hi there! The map can go. Thanks so much")).toEqual(["The map can go"]);
});
