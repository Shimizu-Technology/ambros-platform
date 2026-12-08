import { describe, expect, it, vi } from "vitest";
import {
  BRANCH_HOURS_UNAVAILABLE_MESSAGE,
  fetchPublicBranch,
  fetchPublicBranches,
  isAnnouncementCurrentlyLive,
  isSafeAnnouncementHttpsUrl,
  isSafeAnnouncementRelativePath,
  normalizeHoursRows,
  type PublicAnnouncement,
} from "./oceania";

describe("oceania URL, schedule, and API guards", () => {
  const maliciousUrls = [
    "//evil.com",
    "/\\evil.com",
    "/\t/evil.com",
    "/ evil.com",
    "javascript:alert(1)",
    "data:text/html,hi",
    "http://example.com",
  ];

  it("rejects open-redirect bypasses and unsafe schemes in announcement CTA URLs", () => {
    for (const url of maliciousUrls) {
      expect(isSafeAnnouncementRelativePath(url), `relative reject: ${JSON.stringify(url)}`).toBe(
        false,
      );
      expect(isSafeAnnouncementHttpsUrl(url), `https reject: ${JSON.stringify(url)}`).toBe(false);
    }

    expect(isSafeAnnouncementRelativePath("/oceania/guam-hq")).toBe(true);
    expect(isSafeAnnouncementRelativePath("/contact?door=new_account")).toBe(true);
    expect(isSafeAnnouncementHttpsUrl("https://currentcnmi.com")).toBe(true);
  });

  it("fails closed in isAnnouncementCurrentlyLive when starts_at or ends_at is unparseable", () => {
    const base: PublicAnnouncement = {
      id: 1,
      title: "Notice",
      body: "Body",
      cta_label: null,
      cta_url: null,
      branch_id: null,
      branch_slug: null,
      branch_name: null,
      timezone: "Pacific/Guam",
      starts_at: "2026-12-08T00:00:00Z",
      ends_at: "2026-12-20T00:00:00Z",
    };

    const now = new Date("2026-12-10T00:00:00Z");
    expect(isAnnouncementCurrentlyLive(base, now)).toBe(true);
    expect(isAnnouncementCurrentlyLive({ ...base, starts_at: "not-a-date" }, now)).toBe(false);
    expect(isAnnouncementCurrentlyLive({ ...base, ends_at: "not-a-date" }, now)).toBe(false);
    expect(isAnnouncementCurrentlyLive({ ...base, ends_at: "" }, now)).toBe(false);
    expect(isAnnouncementCurrentlyLive({ ...base, ends_at: null }, now)).toBe(true);
  });

  it("safely normalizes malformed hours_json arrays", () => {
    expect(normalizeHoursRows("x")).toEqual([]);
    expect(normalizeHoursRows(null)).toEqual([]);
    expect(normalizeHoursRows([{ days: "Mon", hours: "9-5" }, { days: 123 }])).toEqual([
      { days: "Mon", hours: "9-5" },
    ]);
  });

  it("returns explicit error state without placeholder data when API base URL is missing or fetch fails", async () => {
    expect(await fetchPublicBranches("")).toEqual({
      status: "error",
      message: BRANCH_HOURS_UNAVAILABLE_MESSAGE,
    });
    expect(await fetchPublicBranch("guam-hq", "")).toEqual({
      status: "error",
      message: BRANCH_HOURS_UNAVAILABLE_MESSAGE,
    });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await fetchPublicBranches("https://api.example.test")).toEqual({
      status: "error",
      message: BRANCH_HOURS_UNAVAILABLE_MESSAGE,
    });
    expect(await fetchPublicBranch("guam-hq", "https://api.example.test")).toEqual({
      status: "error",
      message: BRANCH_HOURS_UNAVAILABLE_MESSAGE,
    });
    vi.restoreAllMocks();
  });
});
