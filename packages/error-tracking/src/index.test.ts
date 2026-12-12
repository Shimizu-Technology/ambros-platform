// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import * as Sentry from "@sentry/browser";
import { afterEach, describe, expect, it } from "vitest";
import { initErrorTracking, scrubBreadcrumb, scrubEvent, scrubText, scrubValue } from "./index";

const QR = "7K2M9QXH4TBW8RVN3CJ6PZ1YDF5G";
const SECRETS = [
  "owner@example.test",
  "671-000-0142",
  "000-0199",
  "6710000123",
  "+16710000100",
  "CGR-AB12CD34EF",
  "CG-7KQ2MX",
  QR,
  "7K2M-9QXH-4TBW-8RVN-3CJ6-PZ1Y-DF5G",
  "abc.def-ghi",
  "eyJhbGci",
];

// The vectors the Ruby scrubber's spec runs too (api/spec/services/error_tracking_scrubber_spec.rb).
// Vitest runs from this package (jsdom gives import.meta.url an http: scheme).
const VECTORS = JSON.parse(
  readFileSync(path.join(process.cwd(), "scrub-vectors.json"), "utf8"),
) as {
  scrubbed: Array<{ note: string; in: string; out: string }>;
  unchanged: string[];
  linear: Array<{ note: string; repeat: string; times: number; suffix: string; max_ms: number }>;
};

describe("scrubText on the shared vectors", () => {
  for (const vector of VECTORS.scrubbed) {
    it(`scrubs ${vector.note}: ${vector.in.slice(0, 60)}`, () => {
      expect(scrubText(vector.in)).toBe(vector.out);
    });
  }
  for (const vector of VECTORS.linear) {
    it(`stays fast on long input: ${vector.note}`, () => {
      const text = vector.repeat.repeat(vector.times) + vector.suffix;
      const started = performance.now();
      expect(scrubText(text)).toBe(text);
      expect(performance.now() - started).toBeLessThan(vector.max_ms);
    });
  }
  for (const text of VECTORS.unchanged) {
    it(`leaves readable text alone: ${text.slice(0, 60)}`, () => {
      expect(scrubText(text)).toBe(text);
    });
  }
});

describe("scrubText", () => {
  it("removes printed-QR codes from the /s/ path and #code= fragments", () => {
    expect(scrubText(`https://current.example.test/s/${QR}`)).toBe(
      "https://current.example.test/s/[Filtered]",
    );
    expect(scrubText(`https://current.example.test/scan#code=${QR}&x=1`)).toBe(
      "https://current.example.test/scan#code=[Filtered]&x=1",
    );
  });

  it("removes secret-looking query values, S3 signatures included", () => {
    expect(
      scrubText("https://b.s3.example.test/f.pdf?X-Amz-Signature=abc123&page=2&refresh_token=r1"),
    ).toBe(
      "https://b.s3.example.test/f.pdf?X-Amz-Signature=[Filtered]&page=2&refresh_token=[Filtered]",
    );
  });

  it("removes emails, phone numbers, member and pickup codes, QR tokens and bearer tokens", () => {
    const scrubbed = scrubText(
      "owner@example.test (+16710000100, 671-000-0142, 671.000.0199, 6710000123) CGR-AB12CD34EF " +
        `CG-7KQ2MX ${QR} 7K2M-9QXH-4TBW-8RVN-3CJ6-PZ1Y-DF5G Bearer abc.def-ghi ` +
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_part",
    );
    for (const secret of SECRETS) expect(scrubbed).not.toContain(secret);
    for (const word of [
      "[email]",
      "[phone]",
      "[member code]",
      "[pickup code]",
      "[token]",
      "[jwt]",
    ]) {
      expect(scrubbed).toContain(word);
    }
  });

  it("keeps ordinary error text, chunk names, versions, dates and small ids readable", () => {
    const message =
      "TypeError: Cannot read properties of undefined (reading 'items') at /assets/index-Bx3k9Q2a.js:1:4521 on 2026-12-12 12:30, v3.3.14, id 4521";
    expect(scrubText(message)).toBe(message);
  });
});

describe("scrubValue and scrubBreadcrumb", () => {
  it("filters personal keys at any depth and scrubs strings", () => {
    expect(
      scrubValue({
        phone: "+16710000100",
        nested: { member_code: "CGR-AB12CD34EF", note: "x", reason: "call owner@example.test" },
        list: [`/s/${QR}`],
      }),
    ).toEqual({
      phone: "[Filtered]",
      nested: { member_code: "[Filtered]", note: "[Filtered]", reason: "call [email]" },
      list: ["/s/[Filtered]"],
    });
  });

  it("drops ui.* breadcrumbs, which name elements by aria-label or title", () => {
    expect(
      scrubBreadcrumb({
        category: "ui.click",
        message: 'button[aria-label="Open the inquiry from Jane Doe"]',
      }),
    ).toBeNull();
  });

  it("keeps a fetch breadcrumb's method and status and scrubs its URL", () => {
    expect(
      scrubBreadcrumb({
        message: "owner@example.test",
        data: {
          method: "POST",
          status_code: 404,
          url: "https://api.example.test/api/v1/rewards/claims?email=owner%40example.test",
          body: "{}",
        },
      }),
    ).toEqual({
      message: "[email]",
      data: {
        method: "POST",
        status_code: 404,
        url: "https://api.example.test/api/v1/rewards/claims?email=[Filtered]",
        body: "[Filtered]",
      },
    });
  });

  it("drops the request body, cookies, query string, headers but the user agent, and the user", () => {
    const event = scrubEvent({
      request: {
        url: `https://current.example.test/scan#code=${QR}`,
        data: "{}",
        cookies: { s: "1" },
        query_string: "a=1",
        headers: { "User-Agent": "UA", Referer: "https://x.test/?token=t" },
      },
      user: { email: "owner@example.test" },
    });
    expect(event).toEqual({
      request: {
        url: "https://current.example.test/scan#code=[Filtered]",
        headers: { "User-Agent": "UA" },
      },
    });
  });
});

describe("initErrorTracking", () => {
  afterEach(async () => {
    await Sentry.close();
  });

  it("starts nothing without a DSN", () => {
    expect(initErrorTracking({ dsn: "  ", app: "current", environment: "preview" })).toBe(false);
    expect(Sentry.isInitialized()).toBe(false);
  });

  it("records no DOM click breadcrumb, so a name in an aria-label or title never leaves", async () => {
    const sent: string[] = [];
    initErrorTracking({
      dsn: "https://public@o1.ingest.sentry.example.test/1",
      app: "admin",
      environment: "preview",
      transport: () => ({
        send: async (envelope) => {
          sent.push(JSON.stringify(envelope));
          return {};
        },
        flush: async () => true,
      }),
    });
    const row = document.createElement("button");
    row.setAttribute("aria-label", "Open the inquiry from Jane Doe");
    row.title = "Jane Doe";
    document.body.appendChild(row);
    row.click();
    row.dispatchEvent(new KeyboardEvent("keypress", { bubbles: true }));
    Sentry.captureException(new Error("after a click"));
    await Sentry.flush(2000);

    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain("Jane Doe");
    expect(sent[0]).not.toContain("ui.click");
    expect(sent[0]).not.toContain("ui.input");
  });

  it("sends a scrubbed event with personal data collection off", async () => {
    const sent: string[] = [];
    window.history.replaceState(null, "", `/scan#code=${QR}`);
    initErrorTracking({
      dsn: "https://public@o1.ingest.sentry.example.test/1",
      app: "current",
      environment: "preview",
      transport: () => ({
        send: async (envelope) => {
          sent.push(JSON.stringify(envelope));
          return {};
        },
        flush: async () => true,
      }),
    });
    Sentry.setUser({ email: "owner@example.test", ip_address: "203.0.113.9" });
    Sentry.addBreadcrumb({ category: "fetch", data: { url: `https://api.example.test/s/${QR}` } });
    Sentry.captureException(new Error("no member CGR-AB12CD34EF for owner@example.test"));
    await Sentry.flush(2000);

    expect(sent).toHaveLength(1);
    const payload = sent[0]!;
    for (const secret of [...SECRETS, "203.0.113.9"]) expect(payload).not.toContain(secret);
    expect(payload).toContain("[member code]");
    // The SDK sends the page URL without its fragment, and the trace ids untouched.
    expect(payload).toContain('"url":"http://localhost:3000/scan"');
    expect(payload).toMatch(/"trace_id":"[0-9a-f]{32}"/);
    expect(payload).toContain('"app":"current"');
  });
});
