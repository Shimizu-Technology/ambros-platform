// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  drawDateLabel,
  packBalanceText,
  ItemSheetTop,
  ItemTile,
  LOW_STOCK_AT,
  LowStockLine,
  PICKUP_HOLD,
  PICKUP_HOLD_MISSED,
  shopItemKicker,
  shopItemText,
} from "./index";

afterEach(cleanup);

const PHOTO = { src: "https://media.example.invalid/cap.webp", alt: "A synthetic cap" };

describe("whole packs from zero", () => {
  it.each([
    [165, 17, 170],
    [175, 18, 180],
    [185, 19, 190],
  ])("shows the surplus for %i points", (price, packs, total) => {
    expect(packBalanceText(price, 10)).toBe(
      `From zero, ${packs} packs earn ${total} pts. You’ll have 5 pts left.`,
    );
  });
  it("handles exact prices and a single point left", () => {
    expect(packBalanceText(40, 10)).toBe("4 packs if you're starting from zero.");
    expect(packBalanceText(40, 40)).toBe("1 pack if you're starting from zero.");
    expect(packBalanceText(9, 10)).toBe("From zero, 1 pack earns 10 pts. You’ll have 1 pt left.");
  });
});

describe("ItemTile", () => {
  it("is a button with the New marker when it opens something", () => {
    const onClick = vi.fn();
    render(
      <ItemTile
        pointsPerPack={10}
        name="Cap"
        points={80}
        photo={PHOTO}
        isNew
        onClick={onClick}
        testId="t"
      />,
    );
    const tile = screen.getByTestId("t");
    expect(tile.tagName).toBe("BUTTON");
    expect(tile.className).toBe("tile");
    expect(tile.querySelector("img.shirt-cutout")).toBeNull();
    expect(tile.textContent).toContain("New");
    expect(tile.textContent).toContain("80 pts · 8 twelve-packs");
    fireEvent.click(tile);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("is a plain block in the preview, sold out wins over New, and a drawing is per entry", () => {
    render(
      <ItemTile
        pointsPerPack={10}
        name="Cooler"
        points={20}
        photo={PHOTO}
        soldOut
        isNew
        drawing
        testId="t"
      />,
    );
    const tile = screen.getByTestId("t");
    expect(tile.tagName).toBe("DIV");
    expect(tile.className).toBe("tile out");
    expect(tile.textContent).toContain("Out of stock");
    expect(tile.textContent).not.toContain("New");
    expect(tile.textContent).toContain("20 pts an entry · 2 twelve-packs");
  });

  it.each([
    [10, "10 pts · 1 twelve-pack"],
    [81, "81 pts · 9 twelve-packs"],
    ["1,200", "1,200 pts · 120 twelve-packs"],
  ] as const)("converts %s points on the tile and sheet", (points, expected) => {
    const { container } = render(
      <>
        <ItemTile pointsPerPack={10} photo={PHOTO} name="Cap" points={points} />
        <ItemSheetTop
          pointsPerPack={10}
          photo={PHOTO}
          name="Cap"
          kicker="Rewards"
          points={points}
        />
      </>,
    );
    expect(container.querySelector(".tile-p")?.textContent).toBe(expected);
    expect(container.querySelector(".p-pts")?.textContent).toBe(expected);
  });

  it.each([undefined, null, 0, -1, 1.5])("omits unknown or invalid rates (%s)", (pointsPerPack) => {
    const { container } = render(
      <>
        <ItemTile photo={PHOTO} name="Cap" points={80} pointsPerPack={pointsPerPack} />
        <ItemSheetTop
          photo={PHOTO}
          name="Cap"
          kicker="Rewards"
          points={80}
          pointsPerPack={pointsPerPack}
        />
      </>,
    );
    expect(container.querySelector(".tile-p")?.textContent).toBe("80 pts");
    expect(container.querySelector(".p-pts")?.textContent).toBe("80 pts");
    expect(packBalanceText(80, pointsPerPack)).toBeNull();
  });

  it.each([false, true])("marks shirt cutouts on the tile and sheet (framed=%s)", (framed) => {
    const photo = { ...PHOTO, framed, category: "shirts" };
    const { container } = render(
      <>
        <ItemTile photo={photo} name="Shirt" points={80} />
        <ItemSheetTop photo={photo} name="Shirt" kicker="Rewards" points={80} />
      </>,
    );
    expect(container.querySelector(".tile-ph img.shirt-cutout")).not.toBeNull();
    expect(container.querySelector(".p-mat img.shirt-cutout")).not.toBeNull();
  });

  it("frames the photo and shows the placeholder when there's no photo", () => {
    const { container } = render(
      <ItemTile name="Towel" points={9} photo={{ src: null, alt: "Towel", framed: true }} />,
    );
    expect(container.querySelector(".tile-ph.fr")).not.toBeNull();
    expect(screen.getByTestId("item-photo-placeholder")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("ItemSheetTop", () => {
  it("shows the photo, kicker, name, points and what comes under them", () => {
    render(
      <ItemSheetTop photo={PHOTO} kicker="Rewards" name="Cap" points={80}>
        <p>Under the points</p>
      </ItemSheetTop>,
    );
    expect(screen.getByRole("img", { name: "A synthetic cap" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Cap" })).toBeTruthy();
    expect(screen.getByText("Rewards").className).toBe("k");
    expect(screen.getByText("Under the points")).toBeTruthy();
  });
});

describe("LowStockLine", () => {
  it(`shows at ${LOW_STOCK_AT} or fewer, never above or without a number`, () => {
    const { rerender, container } = render(<LowStockLine left={LOW_STOCK_AT} />);
    expect(container.textContent).toBe(`Only ${LOW_STOCK_AT} left`);
    rerender(<LowStockLine left={LOW_STOCK_AT + 1} />);
    expect(container.textContent).toBe("");
    rerender(<LowStockLine left={null} />);
    expect(container.textContent).toBe("");
    for (const left of [0, -2, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      rerender(<LowStockLine left={left} />);
      expect(container.textContent).toBe("");
    }
  });
});

describe("copy", () => {
  it("calls it a prize drawing, never a raffle", () => {
    expect(shopItemKicker({ drawing: true, drawWhen: "Sat, Dec 19" })).toBe(
      "Prize drawing · drawn Sat, Dec 19",
    );
    const text = shopItemText({
      drawing: true,
      drawWhen: "Sat, Dec 19",
      demo: true,
      storeCount: 7,
      perMemberLimit: 3,
    });
    expect(text).toContain("Up to 3 entries per person.");
    const one = (limit: number | null) =>
      shopItemText({ drawing: true, drawWhen: "", storeCount: 7, perMemberLimit: limit });
    expect(one(1)).toContain("Up to 1 entry per person.");
    expect(one(-1)).not.toContain("Up to");
    expect(one(Number.NaN)).not.toContain("Up to");
    expect(text).toContain("Winners are drawn Sat, Dec 19 (demo date).");
    expect(text).toContain("Winners are told here in Rewards");
    expect(text.toLowerCase()).not.toContain("raffle");
    expect(text).not.toContain("@currentguam");
  });

  it("leads with a valid merch limit even when pickup is unavailable", () => {
    const merch = (perMemberLimit: number | null) =>
      shopItemText({
        drawing: false,
        description: "Soft cap.",
        drawWhen: "",
        storeCount: 0,
        perMemberLimit,
      });
    expect(merch(1)).toBe("Limit 1 per member. Soft cap. Pickup isn’t available right now.");
    expect(merch(3)).toContain("Limit 3 per member.");
    for (const limit of [null, 0, -1, 0.5, NaN]) expect(merch(limit)).not.toContain("Limit");
  });

  it("puts the description before the pickup line", () => {
    expect(shopItemKicker({ drawing: false, drawWhen: "", isNew: true })).toBe("Featured");
    expect(
      shopItemText({ drawing: false, description: " Soft cap. ", drawWhen: "", storeCount: 7 }),
    ).toBe(
      `Soft cap. Pick it up at one of 7 stores. Bring a valid 21+ photo ID and your pickup code. ${PICKUP_HOLD}`,
    );
    expect(shopItemText({ drawing: false, drawWhen: "", storeCount: 0 })).toBe(
      "Pickup isn’t available right now.",
    );
    expect(shopItemText({ drawing: false, drawWhen: "", storeCount: null })).toBe(
      `Pick it up at a store. Bring a valid 21+ photo ID and your pickup code. ${PICKUP_HOLD}`,
    );
  });

  it("says missed visits keep their points only under the hold rule", () => {
    const held = shopItemText({ drawing: false, drawWhen: "", storeCount: 2, holdMissed: true });
    expect(held).toContain(PICKUP_HOLD_MISSED);
    expect(held).not.toContain("7 days");
    expect(
      shopItemText({ drawing: false, drawWhen: "", storeCount: 2, holdMissed: false }),
    ).toContain(PICKUP_HOLD);
  });

  it("formats a draw date in Guam time", () => {
    // 2026-12-19 09:00 UTC is 7 PM on Saturday, Dec 19 in Guam.
    expect(drawDateLabel("2026-12-19T09:00:00Z")).toBe("Sat, Dec 19");
    expect(drawDateLabel(null)).toBe("");
    expect(drawDateLabel("not a date")).toBe("");
  });
});
