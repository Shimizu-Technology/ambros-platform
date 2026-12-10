import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, createAdminApiClient } from "./api";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("admin API client: global staff_mfa_required handler", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("notifies subscribers on any request that answers 403 staff_mfa_required, then still throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        jsonResponse(403, {
          error: "mfa_required",
          code: "staff_mfa_required",
          message: "Two-step sign-in is required for your staff access.",
        }),
      ),
    );
    const api = createAdminApiClient(async () => "token", "https://api.example.test");
    const listener = vi.fn();
    const unsubscribe = api.subscribeMfaRequired!(listener);

    await expect(api.listBrands()).rejects.toBeInstanceOf(AdminApiError);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]![0].code).toBe("staff_mfa_required");

    await expect(api.listRewardQrBatches()).rejects.toMatchObject({ code: "staff_mfa_required" });
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    await expect(api.listBrands()).rejects.toBeInstanceOf(AdminApiError);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("ignores a two-step failure from a request that started before a later successful sign-in", async () => {
    const mfaFailure = () =>
      jsonResponse(403, {
        error: "mfa_required",
        code: "staff_mfa_required",
        message: "Two-step.",
      });
    let finishSlow: (response: Response) => void = () => {};
    const fetchMock = vi
      .fn()
      // An old request (sent before two-step) that answers late.
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (finishSlow = resolve)))
      // The person completes two-step: /admin/me succeeds.
      .mockImplementationOnce(async () => jsonResponse(200, { permitted_sections: [] }))
      // A request sent after that still notifies.
      .mockImplementationOnce(async () => mfaFailure());
    vi.stubGlobal("fetch", fetchMock);
    const api = createAdminApiClient(async () => "token", "https://api.example.test");
    const listener = vi.fn();
    api.subscribeMfaRequired!(listener);

    const slow = api.listBrands();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await api.getMe();
    finishSlow(mfaFailure());
    await expect(slow).rejects.toMatchObject({ code: "staff_mfa_required" });
    expect(listener).not.toHaveBeenCalled();

    await expect(api.listBrands()).rejects.toMatchObject({ code: "staff_mfa_required" });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does not notify on other 403s", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(403, {
          error: "forbidden",
          code: "insufficient_permission",
          message: "No.",
        }),
      ),
    );
    const api = createAdminApiClient(async () => "token", "https://api.example.test");
    const listener = vi.fn();
    api.subscribeMfaRequired!(listener);
    await expect(api.listBrands()).rejects.toMatchObject({ code: "insufficient_permission" });
    expect(listener).not.toHaveBeenCalled();
  });

  it("sends the Activity log filters as the API's query keys", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(200, { audit_logs: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const api = createAdminApiClient(async () => "token", "https://api.example.test");
    await api.listAuditLogs({
      page: 2,
      actor: "system",
      area: "careers",
      from: "2026-12-01",
      to: "2026-12-05",
      includeAutomatic: false,
    });
    await api.listAuditLogs({ includeAutomatic: true });
    await api.listAuditLogs();
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "https://api.example.test/api/v1/admin/audit_logs?page=2&per_page=25&actor=system&area=careers&from=2026-12-01&to=2026-12-05&include_automatic=false",
      "https://api.example.test/api/v1/admin/audit_logs?page=1&per_page=25",
      "https://api.example.test/api/v1/admin/audit_logs?page=1&per_page=25",
    ]);
  });

  it("sends homepage and legal settings to their own endpoints", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { homepage: {} }));
    vi.stubGlobal("fetch", fetchMock);
    const api = createAdminApiClient(async () => "token", "https://api.example.test");
    await api.updateHomepage({ hero_headline: "Hi" });
    await api.updateSiteSettings({ terms_markdown: "# Terms" });
    await api.previewStaffRole(5, { branch_id: 2 });
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "https://api.example.test/api/v1/admin/homepage",
      "https://api.example.test/api/v1/admin/site_settings",
      "https://api.example.test/api/v1/admin/staff_roles/5/preview?branch_id=2",
    ]);
  });
});
