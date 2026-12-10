// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AssignmentsEditor } from "./StaffAccessParts";

afterEach(() => cleanup());

describe("AssignmentsEditor", () => {
  it("shortens a long pickup store name so the store list can't widen a phone screen", () => {
    const long =
      "Synthetic Village Convenience Store And Gas Station Next To The Long Beach Park Pavilion";
    render(
      <AssignmentsEditor
        idPrefix="t"
        assignments={[{ role_id: 7, branch_id: null, pickup_store_id: 1 }]}
        roles={[
          {
            id: 7,
            slug: "pickup-staff",
            name: "Pickup staff",
            description: null,
            built_in: true,
            is_owner: false,
            permissions: { "pickup.fulfill": "manage" },
          },
        ]}
        catalog={[]}
        branches={[]}
        pickupStores={[{ id: 1, slug: "store", name: long, village: "Synthetic Village" }]}
        onChange={vi.fn()}
      />,
    );
    const option = screen
      .getAllByRole("option")
      .find((o) => o.textContent?.startsWith("Synthetic"));
    expect(option?.textContent?.length).toBeLessThanOrEqual(60);
    expect(option?.textContent).toContain("… ");
  });

  it("never shows two roles alike, even when their long names share the first 60 letters", () => {
    const shared = "Weekend events, promotions and rewards helpers for every island store team";
    const role = (id: number, name: string) => ({
      id,
      slug: `custom-${id}`,
      name,
      description: null,
      built_in: false,
      is_owner: false,
      permissions: {},
    });
    render(
      <AssignmentsEditor
        idPrefix="t"
        assignments={[{ role_id: 21, branch_id: null, pickup_store_id: null }]}
        roles={[role(21, `${shared} (view)`), role(22, `${shared} (edit, limited)`)]}
        catalog={[]}
        branches={[]}
        pickupStores={[]}
        onChange={vi.fn()}
      />,
    );
    const texts = screen
      .getAllByRole("option")
      .map((o) => o.textContent ?? "")
      .filter((t) => t.startsWith("Weekend"));
    expect(texts).toHaveLength(2);
    expect(texts[0]).not.toBe(texts[1]);
    for (const text of texts) expect(Array.from(text).length).toBeLessThanOrEqual(60);
  });
});
