import { describe, expect, it } from "vitest";
import { brandInquiryUrl, inquiryMessage } from "./brandInquiry";

describe.each(["brand", "q"] as const)("inquiry %s", (key) => {
  const subject = (value: string) => (key === "brand" ? { brand: value } : { q: value });

  it("omits an empty subject and leaves the form blank", () => {
    expect(brandInquiryUrl(subject(" \n\t\u0000 "), "")).toBe("/contact?door=general#inquiry-form");
    expect(inquiryMessage(new URLSearchParams({ [key]: " \r\u0001 " }), "guam-hq")).toBe("");
  });

  it("bounds and cleans both generated and incoming links", () => {
    const text = "  Tea\u0000\r\n\t &\u007f Ice  " + "ü".repeat(5000);
    const topic = ("Tea & Ice " + "ü".repeat(160)).slice(0, 160);
    const link = new URL(brandInquiryUrl(subject(text), "saipan-marpac"), "https://example.test");
    expect(link.searchParams.get(key)).toBe(topic);
    expect(link.searchParams.get("branch")).toBe("saipan-marpac");
    expect(inquiryMessage(new URLSearchParams({ [key]: text }), "saipan-marpac")).toBe(
      `Can you tell me if ${topic} is available on Saipan?`,
    );
  });
});
