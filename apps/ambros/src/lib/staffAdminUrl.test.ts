import { describe, expect, it } from "vitest";
import {
  PREVIEW_STAFF_ADMIN_URL,
  PRODUCTION_STAFF_ADMIN_URL,
  resolveStaffAdminUrl,
} from "./siteSettings";

describe("resolveStaffAdminUrl", () => {
  it("falls back to the preview or production admin host", () => {
    expect(resolveStaffAdminUrl("", "preview")).toBe(PREVIEW_STAFF_ADMIN_URL);
    expect(resolveStaffAdminUrl("", "production")).toBe(PRODUCTION_STAFF_ADMIN_URL);
  });

  it("uses a configured https origin", () => {
    expect(resolveStaffAdminUrl("https://admin.example.test/sign-in", "preview")).toBe(
      "https://admin.example.test",
    );
  });

  it("refuses non-https or malformed values", () => {
    expect(resolveStaffAdminUrl("http://admin.example.test", "production")).toBe(
      PRODUCTION_STAFF_ADMIN_URL,
    );
    expect(resolveStaffAdminUrl("javascript:alert(1)", "preview")).toBe(PREVIEW_STAFF_ADMIN_URL);
    expect(resolveStaffAdminUrl("not a url", "preview")).toBe(PREVIEW_STAFF_ADMIN_URL);
  });
});
