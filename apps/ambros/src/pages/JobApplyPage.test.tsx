// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { JobApplyPage } from "./JobApplyPage";
import { validateApplication } from "../lib/careers";
import { DEFAULT_SITE_SETTINGS, type PublicSiteSettings } from "../lib/siteSettings";
import type { PublicJobDetail } from "../lib/careers";

const SAMPLE_JOB: PublicJobDetail = {
  id: 42,
  slug: "synthetic-warehouse-associate-guam",
  title: "Synthetic Warehouse Associate (Guam)",
  department: "Warehouse & Logistics",
  employment_type: "full_time",
  location_label: "Harmon Industrial Park, Guam",
  summary: "Synthetic structural job fixture for testing private document uploads.",
  responsibilities: "Stage island delivery pallets.",
  qualifications: "Reliable attendance.",
  compensation_note: "Competitive hourly pay",
  published_at: "2026-12-08T00:00:00Z",
  closes_at: null,
  application_pdf_url: "/api/v1/public/jobs/synthetic-warehouse-associate-guam/application.pdf",
  has_external_pdf: false,
  branch: {
    id: 1,
    slug: "guam-hq",
    name: "Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
  },
  effective_fields: [
    {
      key: "valid_drivers_license",
      label: "Do you have a valid driver's license?",
      field_type: "yes_no",
      required: true,
      section: "Eligibility",
    },
  ],
};

const SAMPLE_SETTINGS: PublicSiteSettings = {
  ...DEFAULT_SITE_SETTINGS,
};

function renderJobApplyPage(job: PublicJobDetail = SAMPLE_JOB) {
  return render(
    <MemoryRouter initialEntries={["/careers/synthetic-warehouse-associate-guam"]}>
      <Routes>
        <Route
          path="/careers/:slug"
          element={
            <JobApplyPage
              siteSettings={SAMPLE_SETTINGS}
              apiBaseUrl="https://api.example.test"
              skipRemoteFetch
              initialJob={job}
              initialPlatformMode="preview"
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("JobApplyPage role details (slice C1-HR)", () => {
  it("puts the preview warning and preparation list before the first field", () => {
    vi.stubGlobal("__PLATFORM_MODE__", "preview");
    renderJobApplyPage();
    const name = screen.getByLabelText(/Full name/i);
    const heading = screen.getByRole("heading", { name: "Have these ready" });
    expect(name.closest("form")?.textContent).toContain(
      "Don’t submit this form or upload documents",
    );
    expect(heading.nextElementSibling?.textContent).toBe(
      "Your contact detailsThe shift you can workYour work experienceYour résumé (optional)",
    );
    expect(heading.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("omits test notices in a production build even with preview job data", () => {
    vi.stubGlobal("__PLATFORM_MODE__", "production");
    renderJobApplyPage();
    expect(screen.queryByTestId("careers-preview-notice")).toBeNull();
    expect(screen.queryByText(/Don’t submit this form/)).toBeNull();
    expect(screen.getByText("Have these ready")).toBeTruthy();
  });

  it("shows a saved receipt in production even if the application response says preview", async () => {
    vi.stubGlobal("__PLATFORM_MODE__", "production");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json(
          {
            application: {
              public_reference: "APP-20261209-TEST01",
              job_title: SAMPLE_JOB.title,
              branch_name: SAMPLE_JOB.branch.name,
              preview_mode: true,
              confirmation_notice: "Synthetic preview notice",
            },
          },
          { status: 201 },
        ),
      ),
    );
    renderJobApplyPage();
    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: "Synthetic Candidate" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "candidate@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/Phone number/i), { target: { value: "0000000000" } });
    fireEvent.click(screen.getByLabelText(/^Yes$/i));
    fireEvent.click(screen.getByRole("checkbox", { name: /Applicant privacy notice/i }));
    fireEvent.click(screen.getByRole("button", { name: /Submit application/i }));

    expect((await screen.findByTestId("application-confirmation-notice")).textContent).toBe(
      "Your application was saved.",
    );
    expect(screen.queryByText("Synthetic preview notice")).toBeNull();
  });

  it("renders the full unbroken position title", () => {
    const title = "MicronesiaInternationalChampionshipCollectorsEdition2027";
    renderJobApplyPage({ ...SAMPLE_JOB, title });
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe(`${title}.`);
  });

  it("shows the duties and requirements staff typed, one per line, with the pay and the last day to apply", () => {
    renderJobApplyPage({
      ...SAMPLE_JOB,
      responsibilities: "Load trucks.\nCount stock.",
      qualifications: "Can lift 50 lb.",
      compensation_note: "$15 to $18 an hour",
      closes_at: "2027-01-31T13:59:59Z",
    });
    const duties = screen.getByText(/Load trucks\./);
    expect(duties.textContent).toBe("Load trucks.\nCount stock.");
    expect(duties.className).toContain("whitespace-pre-line");
    expect(screen.getByText("Can lift 50 lb.")).toBeTruthy();
    expect(screen.getByTestId("job-pay").textContent).toBe("$15 to $18 an hour");
    // 11:59:59 pm on January 31 in Guam.
    expect(screen.getByTestId("job-closes").textContent).toBe("Apply by January 31, 2027");
  });

  it("leaves the closing line out when there's no last day, or it can't be read", () => {
    renderJobApplyPage({ ...SAMPLE_JOB, closes_at: "not a date" });
    expect(screen.queryByTestId("job-closes")).toBeNull();
    cleanup();
    renderJobApplyPage();
    expect(screen.queryByTestId("job-closes")).toBeNull();
    expect(screen.getByTestId("job-pay").textContent).toBe("Competitive hourly pay");
  });
});

describe("JobApplyPage when HR changed the questions (form_version)", () => {
  it("reloads the questions, keeps answers whose question is the same kind, and asks the applicant to check", async () => {
    const loaded: PublicJobDetail = {
      ...SAMPLE_JOB,
      form_version: "old-version",
      effective_fields: [
        {
          key: "valid_drivers_license",
          label: "Do you have a valid driver's license?",
          field_type: "yes_no",
          required: true,
        },
        { key: "job_notes", label: "Anything else?", field_type: "text", required: false },
        {
          key: "job_shift",
          label: "Which shift?",
          field_type: "select",
          options: ["Day", "Night"],
          required: false,
        },
      ],
    };
    const current: PublicJobDetail = {
      ...loaded,
      form_version: "new-version",
      effective_fields: [
        // Now a text question under a new key: the old "yes" must not carry over.
        {
          key: "valid_drivers_license_2",
          label: "Do you have a valid driver's license?",
          field_type: "text",
          required: false,
        },
        { key: "job_notes", label: "Anything else?", field_type: "text", required: false },
        // "Night" was renamed: the old choice must not stay picked behind an empty dropdown.
        {
          key: "job_shift",
          label: "Which shift?",
          field_type: "select",
          options: ["Day", "Evening"],
          required: false,
        },
      ],
    };
    const posted: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/applications")) {
        posted.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return {
          ok: false,
          status: 409,
          json: async () => ({
            error: "conflict",
            code: "form_changed",
            message: "This form was updated. Please check your answers.",
          }),
        } as Response;
      }
      if (url.endsWith(`/jobs/${SAMPLE_JOB.slug}`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ job: current, platform_mode: "preview" }),
        } as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderJobApplyPage(loaded);
    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: "Synthetic Candidate" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "candidate@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/Phone number/i), {
      target: { value: "+1 (671) 000-0123" },
    });
    fireEvent.click(screen.getByLabelText(/^Yes$/i));
    fireEvent.change(screen.getByLabelText(/Anything else/i), {
      target: { value: "Night shifts are fine" },
    });
    fireEvent.change(screen.getByLabelText(/Which shift/i), { target: { value: "Night" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Applicant privacy notice/i }));
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));

    await waitFor(() =>
      expect(screen.getByTestId("application-submit-error").textContent).toContain(
        "This form was updated. Please check your answers.",
      ),
    );
    expect(posted[0]).toMatchObject({ form_version: "old-version" });
    // The question is now a text box, empty; the unchanged one keeps its answer.
    expect((screen.getByLabelText(/valid driver's license/i) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText(/Anything else/i) as HTMLInputElement).value).toBe(
      "Night shifts are fine",
    );
    expect(posted[0]).toMatchObject({ answers: expect.objectContaining({ job_shift: "Night" }) });
    expect((screen.getByLabelText(/Which shift/i) as HTMLSelectElement).value).toBe("");
    // Only the questions changed: the consent tick stays.
    expect(
      (screen.getByRole("checkbox", { name: /Applicant privacy notice/i }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: /Submit Application/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("JobApplyPage when the applicant privacy notice changed (slice L1)", () => {
  it("sends the version it showed; on 409 shows the new notice, keeps answers and asks for consent again", async () => {
    const posted: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/applications")) {
        posted.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (posted.length === 1) {
          return {
            ok: false,
            status: 409,
            json: async () => ({
              error: "conflict",
              code: "notice_changed",
              message: "Our applicant privacy notice changed. Please read it and confirm again.",
              privacy_notice_version: "2027-01-v2",
              applicant_privacy_notice: "Synthetic **newer** applicant notice.",
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 201,
          json: async () => ({
            application: {
              public_reference: "APP-20270101-ABC123",
              job_slug: SAMPLE_JOB.slug,
              job_title: SAMPLE_JOB.title,
              branch_name: "Guam Headquarters",
              submitted_at: "2027-01-01T00:00:00Z",
              retain_until: "2028-01-01T00:00:00Z",
              preview_mode: true,
              confirmation_notice: "Synthetic receipt.",
              documents_count: 0,
              documents: [],
            },
          }),
        } as Response;
      }
      if (url.endsWith(`/jobs/${SAMPLE_JOB.slug}`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            job: SAMPLE_JOB,
            applicant_privacy_notice: "Synthetic older applicant notice.",
            privacy_notice_version: "2026-12-v1",
            platform_mode: "preview",
          }),
        } as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={[`/careers/${SAMPLE_JOB.slug}`]}>
        <Routes>
          <Route
            path="/careers/:slug"
            element={
              <JobApplyPage siteSettings={SAMPLE_SETTINGS} apiBaseUrl="https://api.example.test" />
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Synthetic older applicant notice.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: "Synthetic Candidate" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "candidate@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/Phone number/i), {
      target: { value: "+1 (671) 000-0123" },
    });
    fireEvent.click(screen.getByLabelText(/^Yes$/i));
    const consent = () =>
      screen.getByRole("checkbox", { name: /Applicant privacy notice/i }) as HTMLInputElement;
    fireEvent.click(consent());
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));

    await waitFor(() =>
      expect(screen.getByTestId("application-submit-error").textContent).toContain(
        "Our applicant privacy notice changed.",
      ),
    );
    expect(posted[0]).toMatchObject({ privacy_notice_version: "2026-12-v1" });
    expect(screen.getByText("newer").tagName).toBe("STRONG");
    expect(screen.queryByText("Synthetic older applicant notice.")).toBeNull();
    expect(consent().checked).toBe(false);
    expect(screen.getByText("Read the updated notice above, then tick this box.")).toBeTruthy();
    expect((screen.getByLabelText(/Full name/i) as HTMLInputElement).value).toBe(
      "Synthetic Candidate",
    );

    fireEvent.click(consent());
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toMatchObject({
      privacy_notice_version: "2027-01-v2",
      consent_attested: true,
      applicant_full_name: "Synthetic Candidate",
    });
    vi.unstubAllGlobals();
  });
});

describe("JobApplyPage when the questions and the notice both changed", () => {
  it("reloads both and unticks consent, so the retry can't send the new version with the old tick", async () => {
    const loaded: PublicJobDetail = { ...SAMPLE_JOB, form_version: "old-version" };
    const current: PublicJobDetail = {
      ...SAMPLE_JOB,
      form_version: "new-version",
      effective_fields: [
        ...SAMPLE_JOB.effective_fields,
        { key: "job_notes", label: "Anything else?", field_type: "text", required: false },
      ],
    };
    let jobLoads = 0;
    const posted: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/applications")) {
        posted.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return {
          ok: false,
          status: 409,
          json: async () => ({
            error: "conflict",
            code: "form_changed",
            message: "This form was updated. Please check your answers.",
          }),
        } as Response;
      }
      if (url.endsWith(`/jobs/${SAMPLE_JOB.slug}`)) {
        jobLoads += 1;
        const first = jobLoads === 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            job: first ? loaded : current,
            applicant_privacy_notice: first
              ? "Synthetic older applicant notice."
              : "Synthetic newer applicant notice.",
            privacy_notice_version: first ? "2026-12-v1" : "2027-01-v2",
            platform_mode: "preview",
          }),
        } as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={[`/careers/${SAMPLE_JOB.slug}`]}>
        <Routes>
          <Route
            path="/careers/:slug"
            element={
              <JobApplyPage siteSettings={SAMPLE_SETTINGS} apiBaseUrl="https://api.example.test" />
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Synthetic older applicant notice.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: "Synthetic Candidate" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "candidate@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/Phone number/i), {
      target: { value: "+1 (671) 000-0123" },
    });
    fireEvent.click(screen.getByLabelText(/^Yes$/i));
    const consent = () =>
      screen.getByRole("checkbox", { name: /Applicant privacy notice/i }) as HTMLInputElement;
    fireEvent.click(consent());
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));

    await waitFor(() =>
      expect(screen.getByTestId("application-submit-error").textContent).toContain(
        "This form was updated.",
      ),
    );
    expect(posted[0]).toMatchObject({
      privacy_notice_version: "2026-12-v1",
      consent_attested: true,
    });
    expect(screen.getByLabelText(/Anything else/i)).toBeTruthy();
    expect(screen.getByText("Synthetic newer applicant notice.")).toBeTruthy();
    expect(consent().checked).toBe(false);
    expect(screen.getByText("Read the updated notice above, then tick this box.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe("applicant-consent"));

    // The retry can't go out until the applicant ticks the box for the new words.
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));
    expect(posted).toHaveLength(1);
    fireEvent.click(consent());
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toMatchObject({
      privacy_notice_version: "2027-01-v2",
      form_version: "new-version",
      consent_attested: true,
    });
    vi.unstubAllGlobals();
  });
});

describe("JobApplyPage private applicant document upload", () => {
  it("uploads a valid PDF via presigned POST, attaches upload_token on submit, and never persists upload tokens in sessionStorage", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/upload_tokens")) {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            upload_token: "tok_single_use_synthetic_123",
            expires_at: "2026-12-09T03:30:00Z",
            filename: "applicant-resume.pdf",
            content_type: "application/pdf",
            upload: {
              url: "https://private-storage.example.test/upload",
              fields: {
                key: "incoming/abc-123.pdf",
                "Content-Type": "application/pdf",
              },
            },
          }),
        } as Response;
      }

      if (url === "https://private-storage.example.test/upload") {
        expect(init?.method).toBe("POST");
        expect(init?.body).toBeInstanceOf(FormData);
        return { ok: true, status: 204 } as Response;
      }

      if (url.endsWith("/applications")) {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(parsed.upload_token).toBe("tok_single_use_synthetic_123");
        return {
          ok: true,
          status: 201,
          json: async () => ({
            application: {
              public_reference: "APP-20261209-DOC001",
              job_slug: SAMPLE_JOB.slug,
              job_title: SAMPLE_JOB.title,
              branch_name: SAMPLE_JOB.branch.name,
              submitted_at: "2026-12-09T03:00:00Z",
              retain_until: "2027-12-09T03:00:00Z",
              preview_mode: true,
              confirmation_notice:
                "This test site saved your application. Only a Shimizu Technology test inbox gets an email alert.",
              documents_count: 1,
              documents: [
                {
                  id: 99,
                  filename: "applicant-resume.pdf",
                  content_type: "application/pdf",
                  byte_size: 16,
                },
              ],
            },
          }),
        } as Response;
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderJobApplyPage();

    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: "Synthetic Candidate" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "candidate@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/Phone number/i), {
      target: { value: "+1 (671) 000-0123" },
    });
    fireEvent.click(screen.getByLabelText(/^Yes$/i));
    fireEvent.click(screen.getByRole("checkbox", { name: /Applicant privacy notice/i }));

    const pdfFile = new File(["%PDF-1.4\nsample"], "applicant-resume.pdf", {
      type: "application/pdf",
    });
    const input = screen.getByTestId("applicant-document-input");
    fireEvent.change(input, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(screen.getByTestId("attached-document-card").textContent).toContain(
        "applicant-resume.pdf",
      );
    });

    // Verify single-use upload token is NEVER persisted in sessionStorage
    const rawDraft = window.sessionStorage.getItem(`ambros_job_apply_draft_${SAMPLE_JOB.slug}`);
    expect(rawDraft).not.toBeNull();
    expect(rawDraft).not.toContain("tok_single_use_synthetic_123");

    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));

    await waitFor(() => {
      expect(screen.getByTestId("application-public-reference").textContent).toBe(
        "APP-20261209-DOC001",
      );
    });
    expect(screen.getByTestId("application-attached-document-receipt").textContent).toContain(
      "applicant-resume.pdf",
    );
  });

  it("immediately rejects legacy .doc files on the client without calling the API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderJobApplyPage();

    const docFile = new File(["legacy word bytes"], "legacy-resume.doc", {
      type: "application/msword",
    });
    fireEvent.change(screen.getByTestId("applicant-document-input"), {
      target: { files: [docFile] },
    });

    expect(screen.getByTestId("applicant-document-error").textContent).toMatch(
      /Legacy \.doc files are not accepted/i,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("immediately rejects oversized (>10 MB) and empty (0 B) files on the client", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderJobApplyPage();

    const emptyPdf = new File([], "empty.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId("applicant-document-input"), {
      target: { files: [emptyPdf] },
    });
    expect(screen.getByTestId("applicant-document-error").textContent).toMatch(/empty/i);

    const oversizedPdf = new File(["x"], "huge.pdf", { type: "application/pdf" });
    Object.defineProperty(oversizedPdf, "size", { value: 10 * 1024 * 1024 + 1 });
    fireEvent.change(screen.getByTestId("applicant-document-input"), {
      target: { files: [oversizedPdf] },
    });
    expect(screen.getByTestId("applicant-document-error").textContent).toMatch(/10 MB limit/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("recovers cleanly when the presigned upload fails so the applicant can retry or submit without a file", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/upload_tokens")) {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            upload_token: "tok_fail_upload",
            expires_at: "2026-12-09T03:30:00Z",
            filename: "photo.jpg",
            content_type: "image/jpeg",
            upload: {
              url: "https://private-storage.example.test/upload",
              fields: { key: "incoming/fail.jpg" },
            },
          }),
        } as Response;
      }

      if (url === "https://private-storage.example.test/upload") {
        return { ok: false, status: 500 } as Response;
      }

      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderJobApplyPage();

    const jpgFile = new File(["\xff\xd8\xff\xe0jpg"], "photo.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByTestId("applicant-document-input"), {
      target: { files: [jpgFile] },
    });

    await waitFor(() => {
      expect(screen.getByTestId("applicant-document-error").textContent).toMatch(
        /could not be uploaded/i,
      );
    });
    expect(screen.queryByTestId("attached-document-card")).toBeNull();
    expect(
      (screen.getByRole("button", { name: /Submit Application/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("renders a single label for the file upload input with visible keyboard focus-within styling", () => {
    const { container } = renderJobApplyPage();
    const labels = container.querySelectorAll('label[for="applicant-document-upload"]');
    expect(labels.length).toBe(1);
    expect(labels[0]?.className).toContain("focus-within:ring-2");
    expect(labels[0]?.className).toContain("focus-within:ring-red");
    expect(labels[0]?.querySelector('input[id="applicant-document-upload"]')).not.toBeNull();
  });
});

describe("JobApplyPage incomplete application feedback (p1.15)", () => {
  it("marks every missing required field inline, focuses the first one and never calls the API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderJobApplyPage();

    fireEvent.change(screen.getByLabelText(/Phone number/i), { target: { value: "+1 671" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));

    const name = screen.getByLabelText(/Full name/i);
    const email = screen.getByLabelText(/Email address/i);
    const phone = screen.getByLabelText(/Phone number/i);
    const consent = screen.getByRole("checkbox", { name: /Applicant privacy notice/i });
    for (const field of [name, email, phone, consent]) {
      expect(field.getAttribute("aria-invalid")).toBe("true");
      const describedBy = field.getAttribute("aria-describedby");
      expect(describedBy).toBeTruthy();
      expect(document.getElementById(describedBy!)?.textContent).toMatch(/\w/);
    }
    expect(screen.getByLabelText(/^Yes$/i).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Choose Yes or No.")).toBeTruthy();

    // The yes/no question names its radio group (no orphaned <label for>), and the group
    // points at its error.
    const group = screen.getByRole("radiogroup", { name: /valid driver's license/i });
    const groupError = document.getElementById(group.getAttribute("aria-describedby")!);
    expect(groupError?.textContent).toBe("Choose Yes or No.");
    expect(document.querySelector('label[for="career-field-valid_drivers_license"]')).toBeNull();
    expect(screen.getByText(/full phone number/i)).toBeTruthy();

    await waitFor(() => expect(document.activeElement).toBe(name));

    // The summary sits right after the submit button and names the fields above.
    const submit = screen.getByRole("button", { name: /Submit Application/i });
    const summary = screen.getByTestId("application-submit-error");
    expect(submit.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(summary.textContent).toMatch(/Check these 5 fields above/);
    fireEvent.click(within(summary).getByRole("button", { name: "Email address" }));
    expect(document.activeElement).toBe(email);

    // Fixing a field clears its error.
    fireEvent.change(name, { target: { value: "Synthetic Candidate" } });
    expect(name.getAttribute("aria-invalid")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("validateApplication only accepts complete, well-formed answers", () => {
    const base = {
      fullName: "Synthetic Candidate",
      email: "candidate@example.test",
      phone: "+1 (671) 000-0123",
      answers: { valid_drivers_license: "no" },
      consentAttested: true,
      fields: SAMPLE_JOB.effective_fields,
    };
    expect(validateApplication(base)).toEqual({});
    expect(Object.keys(validateApplication({ ...base, email: "not-an-email" }))).toEqual([
      "applicant_email",
    ]);
    expect(Object.keys(validateApplication({ ...base, answers: {} }))).toEqual([
      "answers.valid_drivers_license",
    ]);
  });
});
