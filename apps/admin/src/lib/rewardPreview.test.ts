import { describe, expect, it } from "vitest";
import { drawingDemoNotice, openableRulesUrl } from "./rewardPreview";

// Parity with RewardItem.openable_rules_url? and #raffle_notice (api/app/models/reward_item.rb).
describe("rules link and demo notice", () => {
  const NOTICE = "Demo notice";
  const live = (rulesUrl: string) =>
    drawingDemoNotice({
      drawing: true,
      notice: NOTICE,
      platformMode: "production",
      rulesUrl,
      freeEntry: "Mail a card.",
    });

  it("accepts an https link with a host", () => {
    expect(openableRulesUrl("https://example.test/rules")).toBe(true);
    expect(openableRulesUrl(" https://example.test:8443/rules?x=1 ")).toBe(true);
    expect(live("https://example.test/rules")).toBeNull();
  });

  it("refuses port 0, an empty host and non-https, and keeps the notice for them", () => {
    for (const url of [
      "https://example.test:0/rules",
      "https:///rules",
      "https://",
      "http://example.test/rules",
      "https://example.test:65536/rules",
    ]) {
      expect(openableRulesUrl(url)).toBe(false);
      expect(live(url)).toBe(NOTICE);
    }
  });

  it("keeps the notice off the live site, and for merch shows none", () => {
    expect(
      drawingDemoNotice({
        drawing: true,
        notice: NOTICE,
        platformMode: "preview",
        rulesUrl: "https://example.test/rules",
        freeEntry: "Mail a card.",
      }),
    ).toBe(NOTICE);
    expect(
      drawingDemoNotice({
        drawing: false,
        notice: NOTICE,
        platformMode: "production",
        rulesUrl: "",
        freeEntry: "",
      }),
    ).toBeNull();
  });
});
