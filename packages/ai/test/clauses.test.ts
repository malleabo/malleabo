import { expect, it } from "vitest";
import { clausesOf, said } from "../src/clauses.js";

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

it("repeats a verb that was only said once", () => {
  expect(cut("put orders at the top and the map at the bottom")).toEqual(["put orders at the top", "put the map at the bottom"]);
  expect(cut("make the map bigger and reviews smaller")).toEqual(["make the map bigger", "make reviews smaller"]);
  expect(cut("put orders at the top, map and stock at the bottom")).toEqual(["put orders at the top", "put map at the bottom", "put stock at the bottom"]);
  expect(cut("put orders at the top and the map can go")).toEqual(["put orders at the top", "the map can go"]);
  expect(cut("put orders at the top. reviews bigger")).toEqual(["put orders at the top", "reviews bigger"]);
});

it("leaves \"i don't need\" out of the names", () => {
  expect(cut("i dont need the map or the channels. take them both off")).toEqual(["take the map off", "take the channels off"]);
});

it("leaves one request in one piece", () => {
  for (const text of ["profits and losses", "make the high and low tides bigger", "show top products and low stock", "swap the map and the reviews", "the calendar is eating half my screen, cut it down", "lose the map, nobody looks at it", "make it dark and compact"]) expect(cut(text)).toEqual([text]);
  expect(cut("drop the cakes and pies", (a, b) => a.endsWith("cakes") && b.startsWith("pies"))).toEqual(["drop the cakes and pies"]);
});

it("skips small talk", () => {
  expect(cut("Hi there! The map can go. Thanks so much")).toEqual(["The map can go"]);
});

it("doesn't take a remark for another request", () => {
  for (const text of ["bidder map is just decoration, off it goes", "i already know my best sellers, you can take that list down", "hide the money chart, my staff can see this screen"]) expect(cut(text)).toEqual([text]);
  expect(cut("collectors keep asking about the pieces and i lose track")).not.toContain("i lose track");
});

it("hears the one thing they say in so many words", () => {
  for (const [text, want] of [["make the crew shifts bigger", "bigger"], ["sales gone", "remove"], ["drop the idle time", "remove"], ["drop the idle time to the bottom", "last"], ["the map is kinda huge", "smaller"], ["press hours up top", "first"]] as const) expect([text, said(text)]).toEqual([text, want]);
  for (const text of ["it doesnt have to be that massive", "lots with the priciest first", "newest at top", "orders bigger than 100", "how big is the map", "i lose track", "show sales"]) expect([text, said(text)]).toEqual([text, undefined]);
});
