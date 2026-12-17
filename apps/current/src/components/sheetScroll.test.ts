// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { revealInSheet, withItsError } from "./sheetScroll";

const rect = (top: number, bottom: number) => () => ({ top, bottom }) as DOMRect;

/** A sheet body from y=100 to y=300 (no pinned footer), scrolled to 500. */
function sheet() {
  const body = document.createElement("div");
  body.getBoundingClientRect = rect(100, 300);
  let scrollTop = 500;
  Object.defineProperty(body, "scrollTop", {
    get: () => scrollTop,
    set: (v: number) => {
      scrollTop = v;
    },
  });
  return body;
}
const at = ([top, bottom]: readonly [number, number]) => {
  const el = document.createElement("div");
  el.getBoundingClientRect = rect(top, bottom);
  return el;
};

afterEach(() => document.body.replaceChildren());

describe("revealInSheet (8px of air at either end)", () => {
  it.each([
    ["fits and is in view: stays put", [150, 200], [200, 220], 0],
    ["fits, above the top: up to the field's top", [80, 130], [130, 150], -28],
    ["fits, below the end: down until the message clears it", [250, 300], [300, 320], 28],
    ["too tall, above the top: the field's top wins", [60, 110], [110, 400], -48],
    ["too tall, below the end: stops at the field's top", [250, 300], [300, 600], 142],
  ] as const)("%s", (_name, field, message, moved) => {
    const body = sheet();
    revealInSheet(body, [at(field), at(message)]);
    expect(body.scrollTop - 500).toBe(moved);
  });
});

describe("withItsError", () => {
  it("finds every description of an invalid field, and none of a valid one", () => {
    document.body.innerHTML =
      '<input aria-invalid="true" aria-describedby=" hint  gone error "><p id="hint"></p><p id="error"></p>';
    const field = document.querySelector("input")!;
    expect(
      withItsError(field)
        .slice(1)
        .map((el) => el.id),
    ).toEqual(["hint", "error"]);
    field.removeAttribute("aria-invalid");
    expect(withItsError(field)).toEqual([field]);
  });
});
