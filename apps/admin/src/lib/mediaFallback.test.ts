import { describe, expect, it } from "vitest";
import type { AdminMosaicMediaRef } from "../types/admin";
import { savedFallback, savedPhotoBlockers } from "./mediaFallback";

// A supplier photo still waiting on approval, in preview (so it's serveable here).
const SUPPLIER: AdminMosaicMediaRef = {
  id: 7,
  object_key: "media/2026/synthetic-supplier.webp",
  url: "https://media.example.test/supplier.webp",
  alt_text: "Synthetic supplier photo",
  license_status: "licensed",
  usage_scope: "archival_corporate",
  depicts_alcohol_or_tobacco: false,
  needs_supplier_clearance: true,
  shows_minors: false,
  serveable_in_current_mode: true,
  open_page_safe: false,
};

describe("savedFallback", () => {
  it("never warns about supplier approval on an open-corporate slot (the founder photos)", () => {
    expect(savedPhotoBlockers(SUPPLIER, "open_corporate")).toEqual([]);
    expect(savedFallback(SUPPLIER, "open_corporate")).toMatchObject({
      eligible: true,
      reasons: [],
    });
  });

  // Slice M-Rights: view-only staff see the waiting badge through the saved photo.
  it("passes the waiting-for-approval flag through, and is false without one", () => {
    expect(savedFallback({ ...SUPPLIER, waiting_for_approval: true })).toMatchObject({
      waiting_for_approval: true,
    });
    expect(savedFallback(SUPPLIER)).toMatchObject({ waiting_for_approval: false });
  });

  it("keeps the open-page rule (and the server's verdict) for the homepage slots", () => {
    expect(savedFallback(SUPPLIER)).toMatchObject({
      eligible: false,
      reasons: ["Needs supplier clearance."],
    });
  });

  it("still flags what every open slot refuses", () => {
    const minors = { ...SUPPLIER, shows_minors: true, needs_supplier_clearance: false };
    expect(savedFallback(minors, "open_corporate")).toMatchObject({
      eligible: false,
      reasons: ["Shows minors."],
    });
    expect(savedFallback(null, "open_corporate")).toBeNull();
  });
});
