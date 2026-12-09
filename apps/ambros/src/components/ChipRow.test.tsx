// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChipRow } from "./ChipRow";

afterEach(cleanup);

describe("ChipRow", () => {
  it("is one labelled, non-wrapping scroll row", () => {
    render(
      <ChipRow label="Filter by island" testId="row">
        <button type="button">Guam</button>
        <button type="button">Saipan</button>
      </ChipRow>,
    );
    const row = screen.getByTestId("row");
    expect(row.getAttribute("role")).toBe("group");
    expect(row.getAttribute("aria-label")).toBe("Filter by island");
    expect(row.getAttribute("data-scroll-row")).toBe("true");
    expect(row.className).toContain("chip-row");
    expect(row.className).toContain("flex-nowrap");
    expect(row.style.getPropertyValue("--chip-row-inset")).toBe("var(--gutter)");
  });

  it("renders as a list with a card inset, and scrolls the active item into the row", () => {
    const { rerender } = render(
      <ChipRow as="ul" inset="24px" testId="row" activeKey="a">
        <li>
          <a href="/a">A</a>
        </li>
        <li>
          <a href="/b" aria-current="page">
            B
          </a>
        </li>
      </ChipRow>,
    );
    const row = screen.getByTestId("row");
    expect(row.tagName).toBe("UL");
    expect(row.getAttribute("role")).toBeNull();
    expect(row.style.getPropertyValue("--chip-row-inset")).toBe("24px");

    const active = row.querySelector<HTMLElement>('[aria-current="page"]')!;
    Object.defineProperty(active, "offsetLeft", { configurable: true, value: 400 });
    Object.defineProperty(active, "offsetWidth", { configurable: true, value: 80 });
    Object.defineProperty(row, "clientWidth", { configurable: true, value: 300 });
    rerender(
      <ChipRow as="ul" inset="24px" testId="row" activeKey="b">
        <li>
          <a href="/a">A</a>
        </li>
        <li>
          <a href="/b" aria-current="page">
            B
          </a>
        </li>
      </ChipRow>,
    );
    expect(row.scrollLeft).toBeGreaterThan(0);
  });
});
