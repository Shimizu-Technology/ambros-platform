// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminApiError, createAdminApiClient, type AdminApiClient } from "../lib/api";
import type {
  AdminApplicationFormTemplate,
  AdminJobApplication,
  AdminJobPosting,
  AdminMeResponse,
} from "../types/admin";
import { CareersView } from "./CareersView";
import { EVERYWHERE, branchScope, fixtureAssignment, permissionMap } from "../test/roleFixtures";

const SAMPLE_APPLICATION: AdminJobApplication = {
  id: 501,
  public_reference: "APP-20261209-HRDOC1",
  job_posting_id: 11,
  job_slug: "synthetic-warehouse-associate-guam",
  job_title: "Synthetic Warehouse Associate (Guam)",
  branch_id: 1,
  branch_slug: "guam-hq",
  branch_name: "Guam Headquarters",
  applicant_full_name: "Synthetic Applicant One",
  applicant_email: "applicant-one@example.test",
  applicant_phone: "+1 (671) 000-0199",
  applicant_address: null,
  answers_json: [
    {
      key: "valid_drivers_license",
      label: "Do you have a valid driver's license?",
      field_type: "yes_no",
      required: true,
      answer: "yes",
    },
  ],
  consent_attested: true,
  consent_attested_at: "2026-12-09T01:00:00Z",
  privacy_notice_version: "2026-12-v1",
  status: "new",
  internal_notes: null,
  retain_until: "2027-12-09T01:00:00Z",
  legal_hold: false,
  legal_hold_at: null,
  legal_hold_reason: null,
  reviewed_by_staff_user_id: null,
  reviewed_by_name: null,
  documents: [
    {
      id: 701,
      filename: "candidate-resume.pdf",
      content_type: "application/pdf",
      byte_size: 245_760,
      uploaded_at: "2026-12-09T01:00:00Z",
    },
  ],
  created_at: "2026-12-09T01:00:00Z",
  updated_at: "2026-12-09T01:00:00Z",
};

function buildMe(role: "hr_manager" | "branch_manager"): AdminMeResponse {
  return {
    staff_user: {
      id: role === "hr_manager" ? 2 : 3,
      clerk_user_id: `user_${role}`,
      email: `${role}@example.test`,
      full_name: role === "hr_manager" ? "Synthetic HR Manager" : "Synthetic Branch Manager",
      active: true,
      status: "active",
      invited_at: null,
      mfa_required: role === "hr_manager",
      mfa_verified_at: "2026-12-09T00:00:00Z",
      deactivated_at: null,
      roles: [
        fixtureAssignment(role === "hr_manager" ? "hr" : "island-manager", {
          id: 1,
          branch_id: role === "branch_manager" ? 1 : null,
        }),
      ],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    mfa_required: role === "hr_manager",
    mfa_verified: true,
    permitted_sections:
      role === "hr_manager" ? ["dashboard", "careers", "applications"] : ["dashboard", "careers"],
    permissions:
      role === "hr_manager"
        ? permissionMap({
            "careers.jobs": EVERYWHERE,
            "careers.templates": EVERYWHERE,
            "careers.applications": EVERYWHERE,
          })
        : permissionMap({ "careers.jobs": branchScope(1) }),
  };
}

function withCareersPermissions(
  keys: Array<"careers.jobs" | "careers.templates" | "careers.applications">,
): AdminMeResponse {
  const me = buildMe("hr_manager");
  return {
    ...me,
    permitted_sections: [
      "dashboard",
      "careers",
      ...(keys.includes("careers.applications") ? (["applications"] as const) : []),
    ],
    permissions: permissionMap(Object.fromEntries(keys.map((key) => [key, EVERYWHERE]))),
  };
}

function buildMockApi(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
  return {
    listJobPostings: vi.fn().mockResolvedValue({
      job_postings: [],
      branches: [
        {
          id: 1,
          slug: "guam-hq",
          name: "Guam Headquarters",
          territory_code: "GU",
          timezone: "Pacific/Guam",
        },
      ],
      templates: [],
      can_manage_all_branches: true,
    }),
    listJobApplications: vi.fn().mockResolvedValue({
      job_applications: [SAMPLE_APPLICATION],
      meta: { page: 1, per_page: 25, total_count: 1, total_pages: 1 },
    }),
    updateJobApplication: vi.fn().mockResolvedValue({ job_application: SAMPLE_APPLICATION }),
    getJobApplicationDocumentDownload: vi.fn().mockResolvedValue({
      download_url: "https://private-storage.example.test/resumes/501/resume.pdf?X-Amz-Expires=60",
      expires_in: 60,
      filename: "candidate-resume.pdf",
      content_type: "application/pdf",
      byte_size: 245_760,
      content_disposition: 'attachment; filename="candidate-resume.pdf"',
    }),
    downloadJobApplicationDocument: vi.fn().mockResolvedValue({
      blob: new Blob(["%PDF-1.4\nsynthetic-resume"], { type: "application/pdf" }),
      filename: "candidate-resume.pdf",
      contentType: "application/pdf",
    }),
    listApplicationFormTemplates: vi.fn().mockResolvedValue({
      application_form_templates: [],
      branches: [],
      can_manage_global: true,
    }),
    ...overrides,
  } as unknown as AdminApiClient;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

describe("CareersView HR applicant document metadata & audited stream download", () => {
  it("displays attached document metadata for authorized HR manager and triggers audited blob download", async () => {
    const api = buildMockApi();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const originalCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    const createObjectUrlSpy = vi
      .fn()
      .mockReturnValue("blob:https://admin.example.test/synthetic-doc-id");
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    });

    try {
      render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);

      await waitFor(() => {
        expect(
          screen.getByTestId(`admin-application-row-${SAMPLE_APPLICATION.public_reference}`),
        ).toBeTruthy();
      });

      expect(screen.getByText(/1 Attachment/i)).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /Review Application/i }));

      expect(screen.getByTestId("application-document-row-701").textContent).toContain(
        "candidate-resume.pdf",
      );
      expect(screen.getByTestId("application-document-row-701").textContent).toContain(
        "PDF · 240.0 KB",
      );

      fireEvent.click(screen.getByTestId("download-document-btn-701"));

      await waitFor(() => {
        expect(api.downloadJobApplicationDocument).toHaveBeenCalledWith(
          501,
          701,
          "candidate-resume.pdf",
        );
      });
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).not.toHaveBeenCalled();
      await waitFor(
        () => {
          expect(revokeObjectUrlSpy).toHaveBeenCalledWith(
            "blob:https://admin.example.test/synthetic-doc-id",
          );
        },
        { timeout: 2500 },
      );
      expect(screen.getByRole("status").textContent).toMatch(
        /Downloaded "candidate-resume\.pdf" securely/i,
      );
    } finally {
      if (originalCreateObjectUrl) {
        Object.defineProperty(URL, "createObjectURL", originalCreateObjectUrl);
      } else {
        delete (URL as unknown as Record<string, unknown>).createObjectURL;
      }
      if (originalRevokeObjectUrl) {
        Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectUrl);
      } else {
        delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
      }
    }
  });

  it("streams mode=stream with Clerk Bearer token and parses attachment filename in AdminApiClient", async () => {
    const pdfBlob = new Blob(["%PDF-1.4\nstreamed-body"], { type: "application/pdf" });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(
        "https://api.example.test/api/v1/admin/job_applications/501/documents/701/download?mode=stream",
      );
      expect(init?.method).toBe("GET");
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(
        "Bearer synthetic-clerk-jwt",
      );
      return {
        ok: true,
        status: 200,
        headers: new Headers({
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="streamed-resume.pdf"',
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        }),
        blob: async () => pdfBlob,
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = createAdminApiClient(
      async () => "synthetic-clerk-jwt",
      "https://api.example.test",
    );
    const result = await client.downloadJobApplicationDocument(501, 701, "fallback.pdf");

    expect(result.filename).toBe("streamed-resume.pdf");
    expect(result.contentType).toBe("application/pdf");
    expect(result.blob).toBe(pdfBlob);
  });

  it("shows clear inline error feedback if document stream download returns 403", async () => {
    const api = buildMockApi({
      downloadJobApplicationDocument: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "forbidden",
          code: "application_scope_forbidden",
          message: "You can only download applicant documents for your assigned Oceania branch.",
        }),
      ),
    });

    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Review Application/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Review Application/i }));
    fireEvent.click(screen.getByTestId("download-document-btn-701"));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/assigned Oceania branch/i);
    });
  });

  it("never renders HR Applicant Inbox or document download controls for branch_manager", async () => {
    const api = buildMockApi();

    render(<CareersView api={api} me={buildMe("branch_manager")} initialTab="applications" />);

    await waitFor(() => {
      expect(api.listJobPostings).toHaveBeenCalled();
    });

    expect(screen.queryByTestId("hr-applicant-inbox")).toBeNull();
    expect(screen.queryByTestId("download-document-btn-701")).toBeNull();
    expect(api.listJobApplications).not.toHaveBeenCalled();
    expect(api.downloadJobApplicationDocument).not.toHaveBeenCalled();
  });
});

describe("CareersView tabs follow each careers permission separately", () => {
  it("shows only Form Templates, and loads only templates, for someone who holds careers.templates alone", async () => {
    const api = buildMockApi();
    render(<CareersView api={api} me={withCareersPermissions(["careers.templates"])} />);

    await waitFor(() => {
      expect(api.listApplicationFormTemplates).toHaveBeenCalled();
    });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByTestId("branch-manager-careers-scope")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Job Postings" })).toBeNull();
    expect(api.listJobPostings).not.toHaveBeenCalled();
    expect(api.listJobApplications).not.toHaveBeenCalled();
  });

  it("offers only the permitted tabs and falls back to the first one when the requested tab isn't permitted", async () => {
    const api = buildMockApi();
    render(
      <CareersView
        api={api}
        me={withCareersPermissions(["careers.jobs", "careers.applications"])}
        initialTab="templates"
      />,
    );

    await waitFor(() => {
      expect(api.listJobPostings).toHaveBeenCalled();
    });
    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent);
    expect(tabs).toEqual(["Job Postings", "Applicant Inbox"]);
    expect(screen.getByRole("tab", { name: "Job Postings" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(api.listApplicationFormTemplates).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "Applicant Inbox" }));
    await waitFor(() => {
      expect(api.listJobApplications).toHaveBeenCalled();
    });
  });

  it("opens on the Applicant Inbox for someone who holds careers.applications but not careers.jobs", async () => {
    const api = buildMockApi();
    render(<CareersView api={api} me={withCareersPermissions(["careers.applications"])} />);

    await waitFor(() => {
      expect(api.listJobApplications).toHaveBeenCalled();
    });
    expect(api.listJobPostings).not.toHaveBeenCalled();
    expect(api.listApplicationFormTemplates).not.toHaveBeenCalled();
  });

  it("shows templates outside the manage scope as view only and offers only manageable branches", async () => {
    const tpl = (id: number, branchId: number | null): AdminApplicationFormTemplate => ({
      id,
      branch_id: branchId,
      branch_slug: branchId ? `branch-${branchId}` : null,
      branch_name: branchId === 2 ? "Saipan Branch" : branchId === 1 ? "Guam Headquarters" : null,
      slug: `tpl-${id}`,
      name: `Template ${id}`,
      description: null,
      fields_json: [],
      active: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    });
    const ref = (id: number) => ({
      id,
      slug: `branch-${id}`,
      name: id === 2 ? "Saipan Branch" : "Guam Headquarters",
      territory_code: id === 2 ? "MP" : "GU",
      timezone: "Pacific/Guam",
    });
    const api = buildMockApi({
      listApplicationFormTemplates: vi.fn().mockResolvedValue({
        application_form_templates: [tpl(1, null), tpl(2, 1), tpl(3, 2)],
        branches: [ref(1), ref(2)],
        manageable_branches: [ref(2)],
        can_manage_global: false,
      }),
    });
    const me = {
      ...withCareersPermissions(["careers.templates"]),
      permissions: {
        "careers.templates": {
          view: EVERYWHERE,
          manage: branchScope(2),
        },
      },
    };
    render(<CareersView api={api} me={me} />);

    await screen.findByText("Template 3");
    expect(screen.getByTestId("template-view-only-1")).toBeTruthy();
    expect(screen.getByTestId("template-view-only-2")).toBeTruthy();
    expect(screen.queryByTestId("template-view-only-3")).toBeNull();
    expect(screen.getByTestId("locked-template-branch-scope").textContent).toContain(
      "Saipan Branch",
    );

    cleanup();
    const viewOnly = {
      view: EVERYWHERE,
      manage: { all: false, branch_ids: [], pickup_store_ids: [] },
    };
    render(
      <CareersView api={api} me={{ ...me, permissions: { "careers.templates": viewOnly } }} />,
    );
    await screen.findByText("Template 3");
    expect(screen.queryByRole("button", { name: /Save Template/ })).toBeNull();
    expect(screen.getByTestId("template-view-only-3")).toBeTruthy();
  });

  it("makes postings and application review read-only where the person can only view", async () => {
    const posting = (id: number, branchId: number): AdminJobPosting => ({
      id,
      branch_id: branchId,
      branch_slug: `branch-${branchId}`,
      branch_name: branchId === 1 ? "Guam Headquarters" : "Saipan Branch",
      application_form_template_id: null,
      application_form_template_name: null,
      slug: `posting-${id}`,
      title: `Posting ${id}`,
      department: null,
      employment_type: "full_time",
      location_label: null,
      summary: "Synthetic posting.",
      responsibilities: null,
      qualifications: null,
      compensation_note: null,
      custom_fields_json: [],
      printable_pdf_url: null,
      application_pdf_url: "https://example.test/apply.pdf",
      status: "open",
      published_at: null,
      closes_at: null,
      sort_order: 1,
      is_sample: false,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    });
    const none = { all: false, branch_ids: [], pickup_store_ids: [] };
    const api = buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: [posting(31, 1), posting(32, 2)],
        branches: [
          {
            id: 1,
            slug: "guam-hq",
            name: "Guam Headquarters",
            territory_code: "GU",
            timezone: "Pacific/Guam",
          },
          {
            id: 2,
            slug: "saipan",
            name: "Saipan Branch",
            territory_code: "MP",
            timezone: "Pacific/Guam",
          },
        ],
        templates: [],
        can_manage_all_branches: false,
      }),
    });
    const me = {
      ...withCareersPermissions(["careers.jobs", "careers.applications"]),
      permissions: {
        "careers.jobs": { view: EVERYWHERE, manage: branchScope(2) },
        "careers.applications": { view: EVERYWHERE, manage: none },
      },
    };
    render(<CareersView api={api} me={me} />);

    expect(await screen.findByTestId("posting-view-only-31")).toBeTruthy();
    expect(screen.queryByTestId("posting-view-only-32")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /New Job Posting/ }));
    const branchSelect = screen.getByLabelText("Island company") as HTMLSelectElement;
    expect(Array.from(branchSelect.options).map((o) => o.textContent)).toEqual(["Saipan Branch"]);

    fireEvent.click(screen.getByRole("tab", { name: "Applicant Inbox" }));
    fireEvent.click(await screen.findByRole("button", { name: /Review Application/ }));
    expect((screen.getByTestId("app-review-fields-501") as HTMLFieldSetElement).disabled).toBe(
      true,
    );
    expect(screen.getByTestId("download-document-btn-701")).toBeTruthy();
  });
});
