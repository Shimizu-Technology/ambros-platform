// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminJobApplication, AdminMeResponse } from "../types/admin";
import { CareersView } from "./CareersView";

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
        {
          id: 1,
          role,
          branch_id: role === "branch_manager" ? 1 : null,
          pickup_store_id: null,
        },
      ],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    mfa_required: role === "hr_manager",
    mfa_verified: true,
    permitted_sections:
      role === "hr_manager" ? ["dashboard", "careers", "applications"] : ["dashboard", "careers"],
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

describe("CareersView HR applicant document metadata & audited download", () => {
  it("displays attached document metadata for authorized HR manager and triggers audited download", async () => {
    const api = buildMockApi();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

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
      expect(api.getJobApplicationDocumentDownload).toHaveBeenCalledWith(501, 701);
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toMatch(
      /Generated 60-second audited download link for "candidate-resume\.pdf"/i,
    );
  });

  it("shows clear inline error feedback if document download returns 403", async () => {
    const api = buildMockApi({
      getJobApplicationDocumentDownload: vi.fn().mockRejectedValue(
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
    expect(api.getJobApplicationDocumentDownload).not.toHaveBeenCalled();
  });
});
