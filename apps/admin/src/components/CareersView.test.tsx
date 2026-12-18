// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminShell } from "../App";
import { AdminApiError, createAdminApiClient, type AdminApiClient } from "../lib/api";
import type {
  AdminApplicationFormTemplate,
  AdminJobApplication,
  AdminJobPosting,
  AdminMeResponse,
} from "../types/admin";
import { CareersView } from "./CareersView";
import { EVERYWHERE, branchScope, fixtureAssignment, permissionMap } from "../test/roleFixtures";

// Slice C1-HR: Careers, Applications and Application forms on the UI kit in plain words. Jobs
// carry duties, requirements, pay and a last day to apply, how many applied, Make a copy and
// Close (not Delete) once people applied; applications show when they applied, search the
// server by name, filter by job and link to email and phone; forms hide keys and web addresses,
// say how many jobs use them, refuse a delete while in use and preview as applicants see them.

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

const GUAM = {
  id: 1,
  slug: "guam-hq",
  name: "Guam Headquarters",
  territory_code: "GU",
  timezone: "Pacific/Guam",
};
const SAIPAN = {
  id: 2,
  slug: "saipan",
  name: "Saipan Branch",
  territory_code: "MP",
  timezone: "Pacific/Guam",
};

function posting(id: number, overrides: Partial<AdminJobPosting> = {}): AdminJobPosting {
  return {
    id,
    branch_id: 1,
    branch_slug: "guam-hq",
    branch_name: "Guam Headquarters",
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
    applications_count: 0,
    new_applications_count: 0,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
    ...overrides,
  };
}

function template(
  id: number,
  overrides: Partial<AdminApplicationFormTemplate> = {},
): AdminApplicationFormTemplate {
  return {
    id,
    branch_id: null,
    branch_slug: null,
    branch_name: null,
    slug: `tpl-${id}`,
    name: `Template ${id}`,
    description: null,
    fields_json: [],
    active: true,
    jobs_count: 0,
    active_jobs_count: 0,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
    ...overrides,
  };
}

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
      branches: [GUAM],
      templates: [],
      can_manage_all_branches: true,
    }),
    createJobPosting: vi.fn(),
    updateJobPosting: vi.fn(),
    deleteJobPosting: vi.fn().mockImplementation(async (id: number) => ({ deleted: true, id })),
    duplicateJobPosting: vi.fn(),
    listJobApplications: vi.fn().mockResolvedValue({
      job_applications: [SAMPLE_APPLICATION],
      jobs: [
        {
          id: 11,
          title: "Synthetic Warehouse Associate (Guam)",
          status: "open",
          branch_id: 1,
          branch_name: "Guam Headquarters",
        },
        {
          id: 12,
          title: "Synthetic Driver",
          status: "closed",
          branch_id: 1,
          branch_name: "Guam Headquarters",
        },
      ],
      meta: { page: 1, per_page: 25, total_count: 1, total_pages: 1, search: null },
    }),
    updateJobApplication: vi.fn().mockResolvedValue({ job_application: SAMPLE_APPLICATION }),
    downloadJobApplicationDocument: vi.fn().mockResolvedValue({
      blob: new Blob(["%PDF-1.4\nsynthetic-resume"], { type: "application/pdf" }),
      filename: "candidate-resume.pdf",
      contentType: "application/pdf",
    }),
    downloadJobApplicationPdf: vi.fn().mockResolvedValue({
      blob: new Blob(["%PDF-1.4\nblank-form"], { type: "application/pdf" }),
      filename: "ambros-application-synthetic.pdf",
      contentType: "application/pdf",
    }),
    getPaperApplicationForm: vi.fn(),
    startPaperScanUpload: vi.fn(),
    createPaperApplication: vi.fn(),
    listApplicationFormTemplates: vi.fn().mockResolvedValue({
      application_form_templates: [],
      branches: [],
      can_manage_global: true,
    }),
    createApplicationFormTemplate: vi.fn(),
    updateApplicationFormTemplate: vi.fn(),
    deleteApplicationFormTemplate: vi.fn(),
    ...overrides,
  } as unknown as AdminApiClient;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  // Even when a test failed before its own clean-up, no later test inherits a fake fetch.
  vi.unstubAllGlobals();
});

async function openApplication(name = "Synthetic Applicant One") {
  fireEvent.click(await screen.findByRole("button", { name: `Open the application from ${name}` }));
}

describe("Applications", () => {
  it("shows when each person applied first, and opens with email and call links and their files", async () => {
    const api = buildMockApi();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const createObjectURL = vi.fn().mockReturnValue("blob:https://admin.example.test/doc");
    const revokeObjectURL = vi.fn();
    // Own properties, put back exactly as they were, so no later test sees them.
    const saved = (["createObjectURL", "revokeObjectURL"] as const).map(
      (name) => [name, Object.getOwnPropertyDescriptor(URL, name)] as const,
    );
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });

    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    const row = await screen.findByTestId(
      `admin-application-row-${SAMPLE_APPLICATION.public_reference}`,
    );
    const applied = within(row).getByTestId("application-applied-501");
    expect(applied.textContent).toBe("Applied Dec 9, 2026");
    // The applied date comes before the name; retention isn't on the row.
    expect(row.textContent!.indexOf("Applied")).toBeLessThan(
      row.textContent!.indexOf("Synthetic Applicant One"),
    );
    expect(row.textContent).not.toMatch(/Retain/);
    expect(row.textContent).toContain("1 file");

    await openApplication();
    expect(screen.getByTestId("application-email-501").getAttribute("href")).toBe(
      "mailto:applicant-one@example.test",
    );
    expect(screen.getByTestId("application-call-501").getAttribute("href")).toBe(
      "tel:+16710000199",
    );
    expect(screen.getByText(/This one goes on Dec 9, 2027/)).toBeTruthy();
    expect(screen.getByTestId("application-document-row-701").textContent).toContain(
      "PDF · 240 KB",
    );
    // No developer words.
    expect(document.body.textContent).not.toMatch(/Pipeline|Audited|Encrypted|Snapshotted/);

    fireEvent.click(screen.getByTestId("download-document-btn-701"));
    await waitFor(() =>
      expect(api.downloadJobApplicationDocument).toHaveBeenCalledWith(
        501,
        701,
        "candidate-resume.pdf",
      ),
    );
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Downloaded "candidate-resume.pdf".')).toBeTruthy();
    // The file link is let go a moment later, not straight away (the download needs it).
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await waitFor(
      () => expect(revokeObjectURL).toHaveBeenCalledWith("blob:https://admin.example.test/doc"),
      { timeout: 2500 },
    );
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(URL, name, descriptor);
      else delete (URL as unknown as Record<string, unknown>)[name];
    }
  });

  it("explains a refused download in plain words", async () => {
    const api = buildMockApi({
      downloadJobApplicationDocument: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "forbidden",
          code: "application_scope_forbidden",
          message: "HTTP 403",
        }),
      ),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await openApplication();
    fireEvent.click(screen.getByTestId("download-document-btn-701"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "You don't have access to do that. Ask an Owner if you need it.",
    );
  });

  it("searches the server by name, filters by job, and says when only the newest were searched", async () => {
    const api = buildMockApi();
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await screen.findByTestId(`admin-application-row-${SAMPLE_APPLICATION.public_reference}`);

    fireEvent.change(screen.getByLabelText("Find an applicant"), {
      target: { value: "  synthetic one " },
    });
    fireEvent.click(screen.getByTestId("application-search-submit"));
    await waitFor(() =>
      expect(api.listJobApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "synthetic one", page: 1 }),
      ),
    );

    fireEvent.change(screen.getByLabelText("Job"), { target: { value: "12" } });
    await waitFor(() =>
      expect(api.listJobApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "synthetic one", jobPostingId: 12 }),
      ),
    );

    vi.mocked(api.listJobApplications).mockResolvedValueOnce({
      job_applications: [],
      meta: {
        page: 1,
        per_page: 25,
        total_count: 0,
        total_pages: 1,
        search: { query: "nobody", scan_limit: 2000, limited: true },
      },
    });
    fireEvent.change(screen.getByLabelText("Find an applicant"), { target: { value: "nobody" } });
    fireEvent.click(screen.getByTestId("application-search-submit"));
    expect((await screen.findByTestId("applications-search-limited")).textContent).toContain(
      "newest 2,000",
    );
    expect(screen.getByTestId("applications-empty-state").textContent).toContain(
      'Nobody matches "nobody"',
    );
  });

  it("opens on New from the Overview tile's address, then takes the filter off the address", async () => {
    window.history.replaceState(null, "", "/?section=applications&status=new");
    const api = buildMockApi();
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await waitFor(() =>
      expect(api.listJobApplications).toHaveBeenCalledWith(
        expect.objectContaining({ status: "new" }),
      ),
    );
    expect((screen.getByLabelText("Show") as HTMLSelectElement).value).toBe("new");
    expect(window.location.search).toBe("?section=applications");
  });

  it("opens the application an alert email links to", async () => {
    window.history.replaceState(
      null,
      "",
      `/?section=applications&ref=${SAMPLE_APPLICATION.public_reference}`,
    );
    const api = buildMockApi();
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    expect(await screen.findByTestId("application-detail-501")).toBeTruthy();
    expect(api.listJobApplications).toHaveBeenCalledWith(
      expect.objectContaining({ q: SAMPLE_APPLICATION.public_reference }),
    );
  });

  it("never loads applications for staff who only manage jobs", async () => {
    const api = buildMockApi();
    render(<CareersView api={api} me={buildMe("branch_manager")} initialTab="applications" />);
    await waitFor(() => expect(api.listJobPostings).toHaveBeenCalled());
    expect(screen.queryByTestId("hr-applicant-inbox")).toBeNull();
    expect(screen.getByTestId("branch-manager-careers-scope")).toBeTruthy();
    expect(api.listJobApplications).not.toHaveBeenCalled();
  });
});

describe("Jobs", () => {
  it("saves duties, requirements, pay and the last day to apply (end of that day on the island), with no web address typed", async () => {
    const job = posting(31);
    const api = buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: [job],
        branches: [GUAM],
        templates: [],
        can_manage_all_branches: true,
      }),
      updateJobPosting: vi.fn().mockImplementation(async (_id, payload) => ({
        job_posting: { ...job, ...payload },
      })),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 31" }));
    const editor = screen.getByTestId("job-editor-31");
    expect(within(editor).queryByText(/slug|URL/i)).toBeNull();

    fireEvent.change(within(editor).getByLabelText("What the job involves (optional)"), {
      target: { value: "Load trucks.\nCount stock." },
    });
    fireEvent.change(within(editor).getByLabelText("What we're looking for (optional)"), {
      target: { value: "Can lift 50 lb." },
    });
    fireEvent.change(within(editor).getByLabelText("Pay (optional)"), {
      target: { value: "$15 to $18 an hour" },
    });
    fireEvent.change(within(editor).getByLabelText("Last day to apply (optional)"), {
      target: { value: "2027-01-31" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(api.updateJobPosting).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(api.updateJobPosting).mock.calls[0]![1];
    expect(payload).toMatchObject({
      responsibilities: "Load trucks.\nCount stock.",
      qualifications: "Can lift 50 lb.",
      compensation_note: "$15 to $18 an hour",
      closes_at: "2027-01-31T13:59:59.000Z",
    });
    expect(payload).not.toHaveProperty("slug");
    const row = await screen.findByTestId("admin-job-row-posting-31");
    expect(row.textContent).toContain("Last day to apply: Jan 31, 2027");
    expect(row.textContent).toContain("Pay: $15 to $18 an hour");
  });

  it("shows how many applied, offers Close instead of Delete once people applied, and links to their applications", async () => {
    const applied = posting(41, { applications_count: 3, new_applications_count: 1 });
    const empty = posting(42);
    const api = buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: [applied, empty],
        branches: [GUAM],
        templates: [],
        can_manage_all_branches: true,
      }),
      updateJobPosting: vi
        .fn()
        .mockResolvedValue({ job_posting: { ...applied, status: "closed" } }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} />);

    const appliedRow = await screen.findByTestId("admin-job-row-posting-41");
    expect(within(appliedRow).getByTestId("job-applicants-41").textContent).toContain(
      "3 applied · 1 new",
    );
    expect(within(appliedRow).queryByRole("button", { name: "Delete Posting 41" })).toBeNull();
    const emptyRow = screen.getByTestId("admin-job-row-posting-42");
    expect(emptyRow.textContent).toContain("Nobody has applied yet");
    expect(within(emptyRow).getByRole("button", { name: "Delete Posting 42" })).toBeTruthy();
    expect(within(emptyRow).queryByRole("button", { name: "Close the job Posting 42" })).toBeNull();

    fireEvent.click(within(appliedRow).getByRole("button", { name: "Close the job Posting 41" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("3 applications are kept");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close the job" }));
    await waitFor(() =>
      expect(api.updateJobPosting).toHaveBeenCalledWith(41, { status: "closed" }),
    );
    await waitFor(() =>
      expect(
        within(appliedRow).queryByRole("button", { name: "Close the job Posting 41" }),
      ).toBeNull(),
    );

    fireEvent.click(within(appliedRow).getByTestId("job-applicants-41"));
    await waitFor(() =>
      expect(api.listJobApplications).toHaveBeenCalledWith(
        expect.objectContaining({ jobPostingId: 41 }),
      ),
    );
    expect(screen.getByRole("tab", { name: "Applications" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("makes a copy as a draft and opens it to change", async () => {
    const source = posting(51, { title: "Synthetic Driver" });
    const copy = posting(52, {
      title: "Synthetic Driver (copy)",
      status: "draft",
      slug: "synthetic-driver-copy",
    });
    const api = buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: [source],
        branches: [GUAM],
        templates: [],
        can_manage_all_branches: true,
      }),
      duplicateJobPosting: vi.fn().mockResolvedValue({ job_posting: copy }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} />);
    fireEvent.click(await screen.findByRole("button", { name: "Make a copy of Synthetic Driver" }));
    expect(await screen.findByTestId("job-editor-52")).toBeTruthy();
    expect(api.duplicateJobPosting).toHaveBeenCalledWith(51);
    expect(screen.getByRole("status").textContent).toContain('Made a copy of "Synthetic Driver"');
  });

  it("asks before switching tabs with unsaved changes", async () => {
    const api = buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: [posting(61)],
        branches: [GUAM],
        templates: [],
        can_manage_all_branches: true,
      }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 61" }));
    fireEvent.change(screen.getByLabelText("Pay (optional)"), { target: { value: "$20 an hour" } });
    fireEvent.click(screen.getByRole("tab", { name: "Application forms" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Leave without saving?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Stay here" }));
    expect((screen.getByLabelText("Pay (optional)") as HTMLInputElement).value).toBe("$20 an hour");
    expect(api.listApplicationFormTemplates).not.toHaveBeenCalled();
  });

  it("makes jobs read-only where the person can only view, and offers only islands they manage", async () => {
    const none = { all: false, branch_ids: [], pickup_store_ids: [] };
    const api = buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: [posting(31), posting(32, { branch_id: 2, branch_name: "Saipan Branch" })],
        branches: [GUAM, SAIPAN],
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
    fireEvent.click(screen.getByRole("button", { name: "Add a job" }));
    const island = screen.getByLabelText("Island") as HTMLSelectElement;
    expect(Array.from(island.options).map((o) => o.textContent)).toEqual(["Saipan Branch"]);
    fireEvent.click(
      within(screen.getByTestId("job-editor-new")).getByRole("button", { name: "Cancel" }),
    );

    fireEvent.click(screen.getByRole("tab", { name: "Applications" }));
    await openApplication();
    expect((screen.getByTestId("app-review-fields-501") as HTMLFieldSetElement).disabled).toBe(
      true,
    );
    expect(screen.getByTestId("download-document-btn-701")).toBeTruthy();
  });
});

describe("Application forms", () => {
  it("says how many jobs use each form, explains why one can't be deleted, and previews it", async () => {
    const busy = template(1, {
      name: "Warehouse questions",
      jobs_count: 2,
      active_jobs_count: 1,
      fields_json: [
        { key: "weekends", label: "Can you work weekends?", field_type: "yes_no", required: true },
        {
          key: "shift",
          label: "Which shift?",
          field_type: "select",
          required: false,
          options: ["Day", "Night"],
        },
      ],
    });
    const idle = template(2, { name: "Unused form" });
    const api = buildMockApi({
      listApplicationFormTemplates: vi.fn().mockResolvedValue({
        application_form_templates: [busy, idle],
        branches: [GUAM],
        can_manage_global: true,
      }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="templates" />);

    expect((await screen.findByTestId("template-usage-1")).textContent).toBe(
      "2 questions · Used by 2 jobs",
    );
    expect(screen.getByTestId("template-usage-2").textContent).toBe(
      "0 questions · Not used by any job",
    );
    const deleteBusy = screen.getByRole("button", {
      name: "Delete Warehouse questions",
    }) as HTMLButtonElement;
    expect(deleteBusy.disabled).toBe(true);
    expect(screen.getByTestId("disabled-reason").textContent).toBe(
      "Can't delete: 1 open or draft job uses it.",
    );
    expect(
      (screen.getByRole("button", { name: "Delete Unused form" }) as HTMLButtonElement).disabled,
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Preview Warehouse questions" }));
    const preview = screen.getByTestId("form-preview");
    expect(preview.textContent).toContain("Can you work weekends?");
    expect(within(preview).getByRole("combobox").textContent).toContain("Night");
    expect(document.body.textContent).not.toMatch(/Field Key|Slug|tpl-1/);
  });

  it("makes a form with no web address or question keys typed, and explains a refused question", async () => {
    const api = buildMockApi({
      listApplicationFormTemplates: vi.fn().mockResolvedValue({
        application_form_templates: [],
        branches: [GUAM],
        can_manage_global: true,
      }),
      createApplicationFormTemplate: vi.fn().mockRejectedValueOnce(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message:
            'The question "What is your SSN?" can\'t be asked: we never ask applicants for a Social Security or tax number. Change or remove it.',
          details: {
            fields_json: [
              'The question "What is your SSN?" can\'t be asked: we never ask applicants for a Social Security or tax number. Change or remove it.',
            ],
          },
        }),
      ),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="templates" />);
    fireEvent.click(await screen.findByRole("button", { name: "Make a form" }));
    const editor = screen.getByTestId("template-editor-new");
    fireEvent.change(within(editor).getByLabelText("Form name"), {
      target: { value: "Warehouse questions" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Add a question" }));
    fireEvent.change(within(editor).getByLabelText("Question 1"), {
      target: { value: "What is your SSN?" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Save the form" }));

    expect((await within(editor).findByRole("alert")).textContent).toBe(
      'The question "What is your SSN?" can\'t be asked: we never ask applicants for a Social Security or tax number. Change or remove it.',
    );
    const payload = vi.mocked(api.createApplicationFormTemplate).mock.calls[0]![0];
    expect(payload).not.toHaveProperty("slug");
    expect(payload.fields_json).toEqual([
      { key: "", label: "What is your SSN?", field_type: "yes_no", required: true },
    ]);

    fireEvent.click(within(editor).getByRole("button", { name: "Preview the form" }));
    expect(within(editor).getByTestId("form-preview").textContent).toContain("What is your SSN?");
  });

  it("shows forms outside the manage scope as view only and offers only islands the person manages", async () => {
    const api = buildMockApi({
      listApplicationFormTemplates: vi.fn().mockResolvedValue({
        application_form_templates: [
          template(1),
          template(2, { branch_id: 1, branch_name: "Guam Headquarters" }),
          template(3, { branch_id: 2, branch_name: "Saipan Branch" }),
        ],
        branches: [GUAM, SAIPAN],
        manageable_branches: [SAIPAN],
        can_manage_global: false,
      }),
    });
    const me = {
      ...withCareersPermissions(["careers.templates"]),
      permissions: { "careers.templates": { view: EVERYWHERE, manage: branchScope(2) } },
    };
    render(<CareersView api={api} me={me} />);

    await screen.findByText("Template 3");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByTestId("template-view-only-1")).toBeTruthy();
    expect(screen.getByTestId("template-view-only-2")).toBeTruthy();
    expect(screen.queryByTestId("template-view-only-3")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Make a form" }));
    expect(screen.getByTestId("locked-template-branch-scope").textContent).toContain(
      "Saipan Branch",
    );
    expect(api.listJobPostings).not.toHaveBeenCalled();
    expect(api.listJobApplications).not.toHaveBeenCalled();
  });
});

describe("Tabs follow each careers permission separately", () => {
  it("offers only the permitted tabs and falls back to the first one when the requested tab isn't permitted", async () => {
    const api = buildMockApi();
    render(
      <CareersView
        api={api}
        me={withCareersPermissions(["careers.jobs", "careers.applications"])}
        initialTab="templates"
      />,
    );
    await waitFor(() => expect(api.listJobPostings).toHaveBeenCalled());
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Jobs",
      "Applications",
    ]);
    expect(screen.getByRole("tab", { name: "Jobs" }).getAttribute("aria-selected")).toBe("true");
    expect(api.listApplicationFormTemplates).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "Applications" }));
    await waitFor(() => expect(api.listJobApplications).toHaveBeenCalled());
  });

  it("opens on Applications for someone who holds careers.applications but not careers.jobs", async () => {
    const api = buildMockApi();
    render(<CareersView api={api} me={withCareersPermissions(["careers.applications"])} />);
    await waitFor(() => expect(api.listJobApplications).toHaveBeenCalled());
    expect(api.listJobPostings).not.toHaveBeenCalled();
    expect(api.listApplicationFormTemplates).not.toHaveBeenCalled();
  });
});

describe("AdminApiClient document download", () => {
  it("streams mode=stream with the sign-in token and reads the file name", async () => {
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
    expect(result.blob).toBe(pdfBlob);
    vi.unstubAllGlobals();
  });

  it("sends the name search and job filter to the server", async () => {
    const fetchMock = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          headers: new Headers({ "Content-Type": "application/json" }),
          json: async () => ({ job_applications: [] }),
          text: async () => JSON.stringify({ job_applications: [] }),
        }) as unknown as Response,
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = createAdminApiClient(async () => "t", "https://api.example.test");
    await client.listJobApplications({ q: " Zephyrine ", jobPostingId: 4, status: "new", page: 2 });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      "https://api.example.test/api/v1/admin/job_applications?status=new&q=Zephyrine&job_posting_id=4&page=2",
    );
    vi.unstubAllGlobals();
  });
});

describe("Review fixes (Neon on 787b788)", () => {
  function jobsApi(jobs: AdminJobPosting[], overrides: Partial<AdminApiClient> = {}) {
    return buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: jobs,
        branches: [GUAM, SAIPAN],
        templates: [{ id: 7, slug: "tpl-7", name: "Current form", branch_id: null }],
        can_manage_all_branches: true,
      }),
      ...overrides,
    });
  }

  const overview = { counts: {}, ending_soon_days: 7, low_stock_at: 5 };

  it("makes one copy however many times Make a copy is pressed, and says it's working", async () => {
    let finish: (value: { job_posting: AdminJobPosting }) => void = () => undefined;
    const duplicate = vi.fn(
      () =>
        new Promise<{ job_posting: AdminJobPosting }>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <CareersView
        api={jobsApi([posting(81)], { duplicateJobPosting: duplicate })}
        me={buildMe("hr_manager")}
      />,
    );
    const copy = await screen.findByRole("button", { name: "Make a copy of Posting 81" });
    fireEvent.click(copy);
    fireEvent.click(copy);
    expect(duplicate).toHaveBeenCalledTimes(1);
    expect((copy as HTMLButtonElement).disabled).toBe(true);
    expect(copy.textContent).toContain("Making a copy…");
    await act(async () => finish({ job_posting: posting(82, { status: "draft" }) }));
    expect(await screen.findByTestId("job-editor-82")).toBeTruthy();
  });

  it("links the applicant count only for islands whose applications the person can see", async () => {
    const api = jobsApi([
      posting(91, { applications_count: 3 }),
      posting(92, { branch_id: 2, branch_name: "Saipan Branch", applications_count: 2 }),
    ]);
    const me = {
      ...withCareersPermissions(["careers.jobs", "careers.applications"]),
      permissions: {
        "careers.jobs": { view: EVERYWHERE, manage: EVERYWHERE },
        "careers.applications": { view: branchScope(2), manage: branchScope(2) },
      },
    };
    render(<CareersView api={api} me={me} />);
    expect((await screen.findByTestId("job-applicants-91")).tagName).toBe("P");
    expect(screen.getByTestId("job-applicants-92").tagName).toBe("BUTTON");
  });

  it("asks before the row's Close button drops unsaved changes", async () => {
    render(<CareersView api={jobsApi([posting(61)])} me={buildMe("hr_manager")} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 61" }));
    fireEvent.change(screen.getByLabelText("Pay (optional)"), {
      target: { value: "$20 an hour" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close Posting 61" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep changing it" }));
    expect((screen.getByLabelText("Pay (optional)") as HTMLInputElement).value).toBe("$20 an hour");
  });

  it("asks before picking Careers again in the sidebar drops unsaved changes", async () => {
    const api = jobsApi([posting(62)]);
    const me = buildMe("hr_manager");
    const { rerender } = render(<CareersView api={api} me={me} resetNonce={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 62" }));
    fireEvent.change(screen.getByLabelText("Pay (optional)"), {
      target: { value: "$21 an hour" },
    });

    rerender(<CareersView api={api} me={me} resetNonce={1} />);
    let dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Stay here" }));
    expect((screen.getByLabelText("Pay (optional)") as HTMLInputElement).value).toBe("$21 an hour");

    rerender(<CareersView api={api} me={me} resetNonce={2} />);
    dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Leave without saving" }));
    await waitFor(() => expect(screen.queryByTestId("job-editor-62")).toBeNull());
  });

  it("asks before another filter or row drops an application's unsaved changes", async () => {
    const second = {
      ...SAMPLE_APPLICATION,
      id: 502,
      public_reference: "APP-20261209-HRDOC2",
      applicant_full_name: "Synthetic Applicant Two",
    };
    const api = buildMockApi({
      listJobApplications: vi.fn().mockResolvedValue({
        job_applications: [SAMPLE_APPLICATION, second],
        jobs: [],
        meta: { page: 1, per_page: 25, total_count: 2, total_pages: 1 },
      }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await openApplication();
    fireEvent.change(screen.getByLabelText(/^Notes for HR/), {
      target: { value: "Call back Monday" },
    });
    const loads = vi.mocked(api.listJobApplications).mock.calls.length;

    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "closed" } });
    let dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(vi.mocked(api.listJobApplications).mock.calls.length).toBe(loads);

    fireEvent.click(
      screen.getByRole("button", { name: "Open the application from Synthetic Applicant Two" }),
    );
    dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText(/^Notes for HR/) as HTMLTextAreaElement).value).toBe(
      "Call back Monday",
    );
    expect(screen.queryByTestId("application-detail-502")).toBeNull();
  });

  it("closes the open application when staff leave its unsaved changes for another filter", async () => {
    const api = buildMockApi();
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await openApplication();
    fireEvent.change(screen.getByLabelText(/^Notes for HR/), {
      target: { value: "Dropped on purpose" },
    });
    // The same application is still in the list after the filter changes.
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "new" } });
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Leave without saving" }));
    await waitFor(() =>
      expect(api.listJobApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "new" }),
      ),
    );
    expect(screen.queryByTestId("application-detail-501")).toBeNull();
    await openApplication();
    expect((screen.getByLabelText(/^Notes for HR/) as HTMLTextAreaElement).value).toBe("");
    // Nothing unsaved now: another filter doesn't ask.
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "closed" } });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("doesn't load again when the server moves a page past the end to the last one", async () => {
    // The screen thinks there are 2 pages; by the time it asks for page 2, only 1 is left.
    const list = vi.fn().mockResolvedValueOnce({
      job_applications: [SAMPLE_APPLICATION],
      jobs: [],
      meta: { page: 1, per_page: 25, total_count: 26, total_pages: 2 },
    });
    list.mockResolvedValue({
      job_applications: [SAMPLE_APPLICATION],
      jobs: [],
      meta: { page: 1, per_page: 25, total_count: 1, total_pages: 1 },
    });
    const api = buildMockApi({ listJobApplications: list });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await screen.findByText(/Page 1 of 2/);
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    await screen.findByText(/Page 1 of 1/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(list.mock.calls.map((call) => (call[0] as { page: number }).page)).toEqual([1, 2]);
  });

  it("names a pick-from-a-list question with no choices, or the same choice twice, before saving", async () => {
    const api = jobsApi([posting(71)]);
    render(<CareersView api={api} me={buildMe("hr_manager")} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 71" }));
    const editor = screen.getByTestId("job-editor-71");
    fireEvent.click(within(editor).getByRole("button", { name: "Add a question" }));
    fireEvent.change(within(editor).getByLabelText("Question 1"), {
      target: { value: "Which shift?" },
    });
    fireEvent.change(within(editor).getByLabelText("Kind of answer"), {
      target: { value: "select" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Save changes" }));
    expect(within(editor).getByRole("alert").textContent).toBe(
      'The question "Which shift?" needs at least one choice. Put each choice on its own line.',
    );
    fireEvent.change(within(editor).getByLabelText("Choices"), {
      target: { value: "Day\nday" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Save changes" }));
    expect(within(editor).getByRole("alert").textContent).toBe(
      'The question "Which shift?" lists the same choice twice.',
    );
    expect(api.updateJobPosting).not.toHaveBeenCalled();
  });

  it("gives a question a fresh key when its kind of answer changes, and keeps a retired form named", async () => {
    const job = posting(72, {
      application_form_template_id: 9,
      application_form_template_name: "Old warehouse form",
      custom_fields_json: [
        { key: "weekends", label: "Weekends?", field_type: "yes_no", required: true },
        { key: "shift", label: "Shift", field_type: "text", required: false },
      ],
    });
    const api = jobsApi([job], {
      updateJobPosting: vi.fn().mockResolvedValue({ job_posting: job }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 72" }));
    const editor = screen.getByTestId("job-editor-72");
    const form = within(editor).getByLabelText("Application form") as HTMLSelectElement;
    expect(form.value).toBe("9");
    expect(form.selectedOptions[0]!.textContent).toBe("Old warehouse form (no longer offered)");

    fireEvent.change(within(editor).getAllByLabelText("Kind of answer")[0]!, {
      target: { value: "text" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updateJobPosting).toHaveBeenCalled());
    expect(vi.mocked(api.updateJobPosting).mock.calls[0]![1].custom_fields_json).toEqual([
      { key: "", label: "Weekends?", field_type: "text", required: true },
      { key: "shift", label: "Shift", field_type: "text", required: false },
    ]);
  });

  it("Back with an unsaved application, then Keep editing, doesn't bring the alert email's reference back", async () => {
    window.history.replaceState(
      null,
      "",
      `/?section=applications&ref=${SAMPLE_APPLICATION.public_reference}`,
    );
    const api = buildMockApi({
      getMe: vi.fn().mockResolvedValue(buildMe("hr_manager")),
      getOverview: vi.fn().mockResolvedValue(overview),
    });
    render(
      <AdminShell isLoaded isSignedIn userEmail="hr@example.test" api={api} onSignOut={vi.fn()} />,
    );
    expect(await screen.findByTestId("application-detail-501")).toBeTruthy();
    await waitFor(() => expect(window.location.search).not.toContain("ref="));
    fireEvent.change(screen.getByLabelText(/^Notes for HR/), {
      target: { value: "Not saved yet" },
    });

    act(() => {
      window.history.pushState(null, "", "/?section=dashboard");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const prompt = await screen.findByRole("alertdialog");
    fireEvent.click(within(prompt).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(window.location.search).toContain("section=applications");
    expect(window.location.search).not.toContain("ref=");
    expect((screen.getByLabelText(/^Notes for HR/) as HTMLTextAreaElement).value).toBe(
      "Not saved yet",
    );
  });

  it("takes the reference and filter off the address when the person can't open Applications", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=applications&ref=APP-20261209-HRDOC1&status=new",
    );
    const api = buildMockApi({
      getMe: vi.fn().mockResolvedValue(buildMe("branch_manager")),
      getOverview: vi.fn().mockResolvedValue(overview),
    });
    render(
      <AdminShell isLoaded isSignedIn userEmail="bm@example.test" api={api} onSignOut={vi.fn()} />,
    );
    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    await waitFor(() => expect(window.location.search).not.toContain("ref="));
    expect(window.location.search).not.toContain("status=");
    expect(api.listJobApplications).not.toHaveBeenCalled();
  });
});

describe("CodeRabbit on #94: saves don't swallow later edits", () => {
  /** A promise the test settles by hand, so it can act while a save is on its way. */
  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function jobsApi(jobs: AdminJobPosting[], overrides: Partial<AdminApiClient> = {}) {
    return buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: jobs,
        branches: [GUAM],
        templates: [],
        can_manage_all_branches: true,
      }),
      ...overrides,
    });
  }

  it("locks a job's fields while it saves, keeps its editor open, and unlocks them if the save fails", async () => {
    const first = deferred<{ job_posting: AdminJobPosting }>();
    const second = deferred<{ job_posting: AdminJobPosting }>();
    const update = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(
      <CareersView
        api={jobsApi([posting(101), posting(102)], { updateJobPosting: update })}
        me={buildMe("hr_manager")}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 101" }));
    fireEvent.change(screen.getByLabelText("Pay (optional)"), { target: { value: "$15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const pay = screen.getByLabelText("Pay (optional)") as HTMLInputElement;
    expect(pay.matches(":disabled")).toBe(true);
    // Another editor can't open, nor this one close, while the save is on its way.
    fireEvent.click(screen.getByRole("button", { name: "Change Posting 102" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Posting 101" }));
    expect(screen.queryByTestId("job-editor-102")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await act(async () =>
      first.reject(new AdminApiError({ status: 500, error: "x", code: "x", message: "HTTP 500" })),
    );
    expect(screen.getByLabelText("Pay (optional)").matches(":disabled")).toBe(false);
    expect((screen.getByLabelText("Pay (optional)") as HTMLInputElement).value).toBe("$15");

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await act(async () =>
      second.resolve({ job_posting: posting(101, { compensation_note: "$15" }) }),
    );
    await waitFor(() => expect(screen.queryByTestId("job-editor-101")).toBeNull());
  });

  it("keeps a deadline at another time of day when only the pay changes", async () => {
    // Noon on January 31 in Guam.
    const job = posting(103, { closes_at: "2027-01-31T02:00:00Z" });
    const update = vi.fn().mockResolvedValue({ job_posting: job });
    render(
      <CareersView api={jobsApi([job], { updateJobPosting: update })} me={buildMe("hr_manager")} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 103" }));
    expect((screen.getByLabelText("Last day to apply (optional)") as HTMLInputElement).value).toBe(
      "2027-01-31",
    );
    fireEvent.change(screen.getByLabelText("Pay (optional)"), { target: { value: "$16" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]![1]).not.toHaveProperty("closes_at");
    expect(update.mock.calls[0]![1]).toMatchObject({ compensation_note: "$16" });
  });

  it("locks a form's fields while it saves, and closes only the editor that saved", async () => {
    const save = deferred<{ application_form_template: AdminApplicationFormTemplate }>();
    const api = buildMockApi({
      listApplicationFormTemplates: vi.fn().mockResolvedValue({
        application_form_templates: [
          template(1, { name: "Form one" }),
          template(2, { name: "Form two" }),
        ],
        branches: [GUAM],
        can_manage_global: true,
      }),
      updateApplicationFormTemplate: vi.fn().mockReturnValue(save.promise),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="templates" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Form one" }));
    fireEvent.change(screen.getByLabelText("Form name"), {
      target: { value: "Form one, renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByLabelText("Form name").matches(":disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Change Form two" }));
    expect(screen.queryByTestId("template-editor-2")).toBeNull();
    await act(async () =>
      save.resolve({ application_form_template: template(1, { name: "Form one, renamed" }) }),
    );
    await waitFor(() => expect(screen.queryByTestId("template-editor-1")).toBeNull());
  });

  it("locks an application's review while it saves, and doesn't switch rows or filters meanwhile", async () => {
    const save = deferred<{ job_application: AdminJobApplication }>();
    const second = {
      ...SAMPLE_APPLICATION,
      id: 503,
      public_reference: "APP-20261209-HRDOC3",
      applicant_full_name: "Synthetic Applicant Three",
    };
    const api = buildMockApi({
      listJobApplications: vi.fn().mockResolvedValue({
        job_applications: [SAMPLE_APPLICATION, second],
        jobs: [],
        meta: { page: 1, per_page: 25, total_count: 2, total_pages: 1 },
      }),
      updateJobApplication: vi.fn().mockReturnValueOnce(save.promise),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await openApplication();
    fireEvent.change(screen.getByLabelText(/^Notes for HR/), { target: { value: "A" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const notes = screen.getByLabelText(/^Notes for HR/) as HTMLTextAreaElement;
    expect(notes.matches(":disabled")).toBe(true);
    const loads = vi.mocked(api.listJobApplications).mock.calls.length;
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "closed" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Open the application from Synthetic Applicant Three" }),
    );
    expect(vi.mocked(api.listJobApplications).mock.calls.length).toBe(loads);
    expect(screen.queryByTestId("application-detail-503")).toBeNull();

    await act(async () => save.reject(new TypeError("offline")));
    expect(screen.getByLabelText(/^Notes for HR/).matches(":disabled")).toBe(false);
    expect((screen.getByLabelText(/^Notes for HR/) as HTMLTextAreaElement).value).toBe("A");
  });

  it("closes the open application as soon as a filter changes, so nothing is typed into a row the new list may drop", async () => {
    const api = buildMockApi();
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await openApplication();
    fireEvent.change(screen.getByLabelText("Job"), { target: { value: "12" } });
    expect(screen.queryByTestId("application-detail-501")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("CodeRabbit round 2 on #94", () => {
  function jobsApi(jobs: AdminJobPosting[], overrides: Partial<AdminApiClient> = {}) {
    return buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: jobs,
        branches: [GUAM],
        templates: [],
        can_manage_all_branches: true,
      }),
      ...overrides,
    });
  }

  it("sends the status only when staff changed it, and can't close a job while its own save is on its way", async () => {
    let finish: (value: { job_posting: AdminJobPosting }) => void = () => undefined;
    const job = posting(111, { applications_count: 2 });
    const update = vi.fn(
      () =>
        new Promise<{ job_posting: AdminJobPosting }>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <CareersView api={jobsApi([job], { updateJobPosting: update })} me={buildMe("hr_manager")} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 111" }));
    fireEvent.change(screen.getByLabelText("Pay (optional)"), { target: { value: "$17" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((update.mock.calls[0] as unknown[])[1]).not.toHaveProperty("status");
    expect(
      (screen.getByRole("button", { name: "Close the job Posting 111" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await act(async () => finish({ job_posting: { ...job, compensation_note: "$17" } }));
    expect(
      (screen.getByRole("button", { name: "Close the job Posting 111" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("refuses a date no deadline can be made from, and a saved question whose words were cleared", async () => {
    const job = posting(112, {
      custom_fields_json: [
        { key: "job_weekends", label: "Weekends?", field_type: "yes_no", required: true },
      ],
    });
    const update = vi.fn();
    render(
      <CareersView api={jobsApi([job], { updateJobPosting: update })} me={buildMe("hr_manager")} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change Posting 112" }));
    fireEvent.change(screen.getByLabelText("Question 1"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Question 1 needs words, or remove it if it should go.",
    );
    fireEvent.change(screen.getByLabelText("Question 1"), { target: { value: "Weekends?" } });
    fireEvent.change(screen.getByLabelText("Last day to apply (optional)"), {
      target: { value: "10000-01-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText("Pick a real date, like 2027-01-31.")).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it("asks before Try again replaces the list under an application with unsaved notes", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({
        job_applications: [SAMPLE_APPLICATION],
        jobs: [],
        meta: { page: 1, per_page: 25, total_count: 1, total_pages: 1 },
      })
      .mockRejectedValue(new TypeError("offline"));
    render(
      <CareersView
        api={buildMockApi({ listJobApplications: list })}
        me={buildMe("hr_manager")}
        initialTab="applications"
      />,
    );
    // A filter change that fails leaves the old rows openable, with Try again.
    fireEvent.change(await screen.findByLabelText("Show"), { target: { value: "closed" } });
    await screen.findByRole("button", { name: "Try again" });
    await openApplication();
    fireEvent.change(screen.getByLabelText(/^Notes for HR/), { target: { value: "Keep me" } });
    const calls = list.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(list.mock.calls.length).toBe(calls);
    expect((screen.getByLabelText(/^Notes for HR/) as HTMLTextAreaElement).value).toBe("Keep me");
  });
});

describe("Slices C4 and C5: printing blank applications and paper applications", () => {
  it("downloads the blank application from a job row, or opens the job's own PDF", async () => {
    const ours = posting(61);
    const theirs = posting(62, {
      printable_pdf_url: "https://media.example.test/forms/driver.pdf",
    });
    const api = buildMockApi({
      listJobPostings: vi.fn().mockResolvedValue({
        job_postings: [ours, theirs],
        branches: [GUAM],
        templates: [],
        can_manage_all_branches: true,
      }),
    });
    // Under Vitest 4, URL is Node's: its createObjectURL exists but rejects jsdom's Blob.
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    render(<CareersView api={api} me={buildMe("hr_manager")} />);

    const row = await screen.findByTestId("admin-job-row-posting-61");
    fireEvent.click(
      within(row).getByRole("button", { name: "Print blank applications for Posting 61" }),
    );
    await waitFor(() =>
      expect(api.downloadJobApplicationPdf).toHaveBeenCalledWith(61, "posting-61"),
    );
    expect(await screen.findByText(/Downloaded the blank application/)).toBeTruthy();

    const own = within(screen.getByTestId("admin-job-row-posting-62")).getByTestId("job-print-62");
    expect(own.tagName).toBe("A");
    expect(own.getAttribute("href")).toBe("https://media.example.test/forms/driver.pdf");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    for (const spy of [createObjectURL, revokeObjectURL, clickSpy]) spy.mockRestore();
  });

  it("marks paper applications, filters by how they came in, and says which notice they signed", async () => {
    const paper: AdminJobApplication = {
      ...SAMPLE_APPLICATION,
      source: "paper",
      entered_by_name: "Synthetic HR Manager",
      privacy_notice_version: "2026-09-v1",
    };
    const api = buildMockApi({
      listJobApplications: vi.fn().mockResolvedValue({
        job_applications: [paper],
        jobs: [],
        meta: { page: 1, per_page: 25, total_count: 1, total_pages: 1, search: null },
      }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);

    expect((await screen.findByTestId("application-paper-501")).textContent).toBe("Paper");
    fireEvent.click(screen.getByTestId("application-toggle-501"));
    expect(screen.getByTestId("application-consent-501").textContent).toContain(
      "by Synthetic HR Manager. They signed the privacy notice on the form (version 2026-09-v1).",
    );

    fireEvent.change(screen.getByLabelText("Came in"), { target: { value: "paper" } });
    await waitFor(() =>
      expect(api.listJobApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: "paper" }),
      ),
    );
  });

  it("adds a walk-in's paper application with typed answers, a scan and the signed notice", async () => {
    const jobs = [
      {
        id: 11,
        title: "Synthetic Warehouse Associate (Guam)",
        status: "open",
        branch_id: 1,
        branch_name: "Guam Headquarters",
      },
    ];
    const api = buildMockApi({
      listJobApplications: vi.fn().mockResolvedValue({
        job_applications: [],
        jobs,
        meta: { page: 1, per_page: 25, total_count: 0, total_pages: 1, search: null },
      }),
      getPaperApplicationForm: vi.fn().mockResolvedValue({
        job: { id: 11, title: jobs[0]!.title, branch_id: 1, branch_name: "Guam Headquarters" },
        fields: [
          {
            key: "weekends",
            label: "Can you work weekends?",
            field_type: "yes_no",
            required: true,
          },
        ],
        privacy_notice_version: "2026-12-v2",
      }),
      startPaperScanUpload: vi.fn().mockResolvedValue({
        upload_token: "scan-token",
        filename: "form.pdf",
        content_type: "application/pdf",
        upload: {
          url: "https://private-storage.example.test/upload",
          fields: { key: "incoming/x.pdf" },
        },
      }),
      sendFileToStorage: vi.fn().mockResolvedValue(undefined),
      createPaperApplication: vi.fn().mockResolvedValue({
        job_application: { id: 900, public_reference: "APP-20261212-PAPER1", documents_count: 1 },
      }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);

    fireEvent.click(await screen.findByTestId("add-paper-application"));
    await screen.findByLabelText("Full name");
    expect(api.getPaperApplicationForm).toHaveBeenCalledWith(11);
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "Synthetic Walk In" },
    });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+1 671 000 0500" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "walkin@example.test" } });
    fireEvent.change(screen.getByLabelText(/Can you work weekends\?/), {
      target: { value: "yes" },
    });
    expect(
      (screen.getByLabelText("Notice version on the printed form") as HTMLInputElement).value,
    ).toBe("2026-12-v2");
    const scan = new File(["%PDF-1.4"], "form.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId("paper-scan-input"), { target: { files: [scan] } });
    expect(screen.getByText("form.pdf")).toBeTruthy();

    const submit = screen.getByTestId("paper-application-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("paper-notice-signed"));
    fireEvent.click(submit);

    await waitFor(() => expect(api.createPaperApplication).toHaveBeenCalled());
    expect(api.startPaperScanUpload).toHaveBeenCalledWith(11, {
      filename: "form.pdf",
      contentType: "application/pdf",
      byteSize: scan.size,
    });
    expect(api.createPaperApplication).toHaveBeenCalledWith({
      job_posting_id: 11,
      applicant_full_name: "Synthetic Walk In",
      applicant_email: "walkin@example.test",
      applicant_phone: "+1 671 000 0500",
      applicant_address: null,
      answers: { weekends: "yes" },
      notice_signed: true,
      privacy_notice_version: "2026-12-v2",
      scan_upload_tokens: ["scan-token"],
    });
    expect(
      await screen.findByText("Added the paper application APP-20261212-PAPER1."),
    ).toBeTruthy();
    await waitFor(() =>
      expect(api.listJobApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: "paper" }),
      ),
    );
  });

  it("drops the first job's questions as soon as another job is picked, so nothing is sent under the old one", async () => {
    const jobs = [
      {
        id: 11,
        title: "Synthetic First Job",
        status: "open",
        branch_id: 1,
        branch_name: "Guam Headquarters",
      },
      {
        id: 12,
        title: "Synthetic Second Job",
        status: "open",
        branch_id: 1,
        branch_name: "Guam Headquarters",
      },
    ];
    let finishSecond: (value: unknown) => void = () => undefined;
    const getPaperApplicationForm = vi.fn().mockImplementation((jobId: number) =>
      jobId === 11
        ? Promise.resolve({
            job: {
              id: 11,
              title: "Synthetic First Job",
              branch_id: 1,
              branch_name: "Guam Headquarters",
            },
            fields: [
              {
                key: "first_only",
                label: "First job question",
                field_type: "text",
                required: false,
              },
            ],
            privacy_notice_version: "2026-12-v2",
          })
        : new Promise((resolve) => {
            finishSecond = resolve;
          }),
    );
    const api = buildMockApi({
      listJobApplications: vi.fn().mockResolvedValue({
        job_applications: [],
        jobs,
        meta: { page: 1, per_page: 25, total_count: 0, total_pages: 1, search: null },
      }),
      getPaperApplicationForm,
      createPaperApplication: vi.fn(),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);

    fireEvent.click(await screen.findByTestId("add-paper-application"));
    const jobPicker = await screen.findByLabelText("Job they applied for");
    fireEvent.change(jobPicker, { target: { value: "11" } });
    await screen.findByLabelText("First job question");
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "Synthetic Walk In" },
    });

    fireEvent.change(jobPicker, { target: { value: "12" } });
    // Job 12 is still loading: job 11's questions are gone and nothing can be sent.
    expect(screen.queryByLabelText("First job question")).toBeNull();
    expect(screen.queryByLabelText("Full name")).toBeNull();
    expect((screen.getByTestId("paper-application-submit") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(api.createPaperApplication).not.toHaveBeenCalled();

    await act(async () => {
      finishSecond({
        job: {
          id: 12,
          title: "Synthetic Second Job",
          branch_id: 1,
          branch_name: "Guam Headquarters",
        },
        fields: [],
        privacy_notice_version: "2026-12-v2",
      });
    });
    expect(await screen.findByLabelText("Full name")).toBeTruthy();
    expect(screen.queryByLabelText("First job question")).toBeNull();
  });

  it("still asks before switching tabs while a paper application is saving", async () => {
    const jobs = [
      {
        id: 11,
        title: "Synthetic First Job",
        status: "open",
        branch_id: 1,
        branch_name: "Guam Headquarters",
      },
    ];
    const api = buildMockApi({
      listJobApplications: vi.fn().mockResolvedValue({
        job_applications: [],
        jobs,
        meta: { page: 1, per_page: 25, total_count: 0, total_pages: 1, search: null },
      }),
      getPaperApplicationForm: vi.fn().mockResolvedValue({
        job: {
          id: 11,
          title: "Synthetic First Job",
          branch_id: 1,
          branch_name: "Guam Headquarters",
        },
        fields: [],
        privacy_notice_version: "2026-12-v2",
      }),
      createPaperApplication: vi.fn().mockReturnValue(new Promise(() => undefined)),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);

    fireEvent.click(await screen.findByTestId("add-paper-application"));
    fireEvent.change(await screen.findByLabelText("Full name"), {
      target: { value: "Synthetic Walk In" },
    });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+1 671 000 0500" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "walkin@example.test" } });
    fireEvent.click(screen.getByTestId("paper-notice-signed"));
    fireEvent.click(screen.getByTestId("paper-application-submit"));
    await waitFor(() => expect(api.createPaperApplication).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("tab", { name: "Jobs" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Leave without saving?");
  });

  it("doesn't offer paper applications to someone who can only look at applications", async () => {
    const me = buildMe("hr_manager");
    const viewOnly: AdminMeResponse = {
      ...me,
      permissions: {
        ...permissionMap({}),
        "careers.applications": { view: EVERYWHERE, manage: branchScope() },
      },
    };
    render(<CareersView api={buildMockApi()} me={viewOnly} initialTab="applications" />);
    await screen.findByTestId("hr-applicant-inbox");
    await waitFor(() => expect(screen.queryByTestId("add-paper-application")).toBeNull());
  });
});

describe("Legal rules on careers (LC-16, LC-17)", () => {
  it("records how a closed application ended and says what that does to how long it's kept", async () => {
    const decided: AdminJobApplication = {
      ...SAMPLE_APPLICATION,
      status: "closed",
      closed_reason: "hired",
      decided_at: "2026-12-12T01:00:00Z",
      retain_until: "2027-12-12T01:00:00Z",
    };
    const api = buildMockApi({
      updateJobApplication: vi.fn().mockResolvedValue({ job_application: decided }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await openApplication();
    expect(screen.getByTestId("app-retention-501").textContent).toContain(
      "12 months after the later of the date they apply and our decision",
    );
    expect(screen.queryByLabelText(/^How did it end\?/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Where it stands"), { target: { value: "closed" } });
    fireEvent.change(screen.getByLabelText(/^How did it end\?/), { target: { value: "hired" } });
    expect(document.body.textContent).toContain(
      "Hiring someone is a decision about everyone who applied for this job",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.updateJobApplication).toHaveBeenCalledWith(
        501,
        expect.objectContaining({ status: "closed", closed_reason: "hired" }),
      ),
    );
    expect((await screen.findByTestId("app-retention-501")).textContent).toContain(
      "Decision recorded",
    );
  });

  it("flags a saved question the law doesn't allow on the form, without changing it", async () => {
    const flagged = template(1, {
      name: "Old driver questions",
      fields_json: [
        {
          key: "convictions",
          label: "Have you been convicted of a felony?",
          field_type: "yes_no",
          required: false,
        },
      ],
      flagged_questions: [
        {
          key: "convictions",
          label: "Have you been convicted of a felony?",
          reason:
            "The question \"Have you been convicted of a felony?\" can't be asked. Guam law (22 GCA §6102) doesn't allow criminal-history questions before a conditional job offer. Change or remove it.",
        },
      ],
    });
    const api = buildMockApi({
      listApplicationFormTemplates: vi.fn().mockResolvedValue({
        application_form_templates: [flagged],
        branches: [GUAM],
        can_manage_global: true,
      }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="templates" />);
    const notice = await screen.findByTestId("template-flagged-1");
    expect(notice.textContent).toContain("This form has a question Guam law doesn't allow.");
    expect(notice.textContent).toContain(
      "This question isn't shown to applicants until you change it.",
    );
    expect(notice.textContent).toContain("22 GCA §6102");
    expect(screen.getByText("Question to fix")).toBeTruthy();
    expect(api.updateApplicationFormTemplate).not.toHaveBeenCalled();
  });

  it("doesn't promise a new 12 months when the saved decision isn't changing", async () => {
    const decided: AdminJobApplication = {
      ...SAMPLE_APPLICATION,
      status: "closed",
      closed_reason: "hired",
      decided_at: "2026-06-12T01:00:00Z",
      retain_until: "2027-06-12T01:00:00Z",
    };
    const api = buildMockApi({
      listJobApplications: vi.fn().mockResolvedValue({
        job_applications: [decided],
        jobs: [],
        meta: { page: 1, per_page: 25, total_count: 1, total_pages: 1 },
      }),
    });
    render(<CareersView api={api} me={buildMe("hr_manager")} initialTab="applications" />);
    await openApplication();
    expect(document.body.textContent).not.toContain("12 months from today");
    expect(document.body.textContent).toContain("Decision recorded");
    fireEvent.change(screen.getByLabelText(/^How did it end\?/), { target: { value: "withdrew" } });
    expect(document.body.textContent).toContain("we keep the application for 12 months from today");
  });
});
