import { describe, expect, it } from "vitest";
import { mailtoHref, telHref, whatsappHref } from "./index";

describe("@ambros/contact-links", () => {
  it("builds tel: links from typed numbers", () => {
    expect(telHref("+1 (671) 000-0202")).toBe("tel:+16710000202");
    // Ten North American digits, or eleven starting with 1, become +1 numbers.
    expect(telHref("(671) 000-1949")).toBe("tel:+16710001949");
    expect(telHref("671-000-0202")).toBe("tel:+16710000202");
    expect(telHref("1 671 000 1949")).toBe("tel:+16710001949");
    // An international number needs 7 to 15 digits after the +.
    expect(telHref("+680 000 0108")).toBe("tel:+6800000108");
    expect(telHref("+12345")).toBeNull();
    expect(telHref("+1234567890123456")).toBeNull();
    // Extensions.
    expect(telHref("+1 671 000 0202 ext. 12")).toBe("tel:+16710000202;ext=12");
    expect(telHref("(671) 000-0202 ext 3")).toBe("tel:+16710000202;ext=3");
    expect(telHref("671-000-0202 x7")).toBe("tel:+16710000202;ext=7");
    expect(telHref("ext. 12")).toBeNull();
    // Not phone numbers: no link.
    expect(telHref("n/a")).toBeNull();
    expect(telHref("Call the front desk")).toBeNull();
    expect(telHref("000-1949")).toBeNull();
    expect(telHref("671+000-0202")).toBeNull();
    expect(telHref("")).toBeNull();
    expect(telHref(null)).toBeNull();
  });

  it("refuses a value far longer than any phone or address before matching it", () => {
    const spaces = " ".repeat(65_536);
    const hostile = [spaces, `1${spaces}x1`, `${spaces}ext. 12`, `+1${"0".repeat(65_536)}`];
    const started = performance.now();
    for (const value of hostile) {
      expect(telHref(value)).toBeNull();
      expect(whatsappHref(value)).toBeNull();
      expect(mailtoHref(value)).toBeNull();
    }
    expect(mailtoHref(`${"a".repeat(65_536)}@example.test`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(50);
    // The longest stored numbers, extensions included, still link.
    const longest = "+1 (671) 000-0202 ext. 123456";
    expect(telHref(longest)).toBe("tel:+16710000202;ext=123456");
    expect(telHref(`${longest}${" ".repeat(64 - longest.length)}`)).toBe(
      "tel:+16710000202;ext=123456",
    );
    expect(telHref(`${longest}${" ".repeat(65 - longest.length)}`)).toBeNull();
  });

  it("builds mailto: links that can't carry a fragment or query", () => {
    expect(mailtoHref("desk@example.test")).toBe("mailto:desk@example.test");
    expect(mailtoHref("sales#orders@example.test")).toBe("mailto:sales%23orders@example.test");
    expect(mailtoHref("a#b?c@example.test")).toBe("mailto:a%23b%3Fc@example.test");
    expect(mailtoHref("not an email")).toBeNull();
    expect(mailtoHref("desk@localhost")).toBeNull();
    expect(mailtoHref(undefined)).toBeNull();
  });

  it("builds WhatsApp links only from E.164 numbers", () => {
    expect(whatsappHref("+16710000202")).toBe("https://wa.me/16710000202");
    expect(whatsappHref("671-000-0202")).toBeNull();
    expect(whatsappHref("+0123456789")).toBeNull();
  });
});
