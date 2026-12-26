import { expect, it } from "vitest";
import { guamMap } from "./guamMap";

it.each([
  ["  Park\n West  , Guam  ", undefined, "Park West, Guam"],
  ["Park\tWest GUAM", undefined, "Park West, Guam"],
  ["Corner Market", "  Hågat ", "Corner Market, Hågat, Guam"],
  ["Corner Market, Guam", "Piti", "Corner Market, Piti, Guam"],
  ["PITI Pickup", "Piti", "PITI Pickup, Guam"],
])("scopes %s to Guam once", (place, village, expected) => {
  expect(new URL(guamMap(place, village)).searchParams.get("query")).toBe(expected);
});
