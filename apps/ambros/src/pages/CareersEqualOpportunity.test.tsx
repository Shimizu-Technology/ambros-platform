// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { CareersPage } from "./CareersPage";
import { JobApplyPage } from "./JobApplyPage";
import { PrivacyPage } from "./PrivacyPage";
import { DEFAULT_SITE_SETTINGS, type PublicSiteSettings } from "../lib/siteSettings";
import type { PublicJobDetail } from "../lib/careers";

// LC-18: the equal opportunity statement and the accommodation contact, from the Legal pages
// screen, on the Careers page and on every job's application. LC-16: the retention line counts
// from the later of the application and the decision.

const SETTINGS: PublicSiteSettings = {
  ...DEFAULT_SITE_SETTINGS,
  eeo_statement: "Synthetic Ambros equal opportunity words.",
  accommodation_contact: "Email hr@example.test or call (671) 000-0188.",
};

const JOB: PublicJobDetail = {
  id: 7,
  slug: "synthetic-lc18-role",
  title: "Synthetic LC18 Role",
  department: null,
  employment_type: "full_time",
  location_label: null,
  summary: "Synthetic summary.",
  responsibilities: null,
  qualifications: null,
  compensation_note: null,
  published_at: "2026-12-08T00:00:00Z",
  closes_at: null,
  application_pdf_url: "/api/v1/public/jobs/synthetic-lc18-role/application.pdf",
  has_external_pdf: false,
  branch: {
    id: 1,
    slug: "guam-hq",
    name: "Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
  },
  effective_fields: [],
};

afterEach(() => cleanup());

it("shows up to three qualifications before applying and omits a missing list", () => {
  const jobs = [
    { ...JOB, qualifications: "U.S. Citizen. Lift 25 lb\n- Weekend availability; Other item" },
    { ...JOB, id: 8, slug: "other" },
  ];
  render(
    <MemoryRouter>
      <CareersPage siteSettings={SETTINGS} initialJobs={jobs} />
    </MemoryRouter>,
  );
  const list = screen.getByRole("list", { name: "Qualifications" });
  expect(Array.from(list.children, (item) => item.textContent)).toEqual([
    "U.S. Citizen.",
    "Lift 25 lb",
    "Weekend availability",
  ]);
  expect(
    list.compareDocumentPosition(screen.getAllByText("Apply online")[0]!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

describe("Careers equal opportunity statement (LC-18)", () => {
  it("shows the statement and how to ask for an accommodation on the Careers page", () => {
    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <CareersPage
          siteSettings={SETTINGS}
          apiBaseUrl="https://api.example.test"
          skipRemoteFetch
        />
      </MemoryRouter>,
    );
    const notice = screen.getByTestId("careers-eeo-notice");
    expect(notice.textContent).toContain("Equal opportunity employer");
    expect(notice.textContent).toContain("Synthetic Ambros equal opportunity words.");
    expect(screen.getByTestId("careers-accommodation-contact").textContent).toBe(
      "To ask for an accommodation: Email hr@example.test or call (671) 000-0188.",
    );
    expect(document.body.textContent).not.toMatch(/12-Month Retention/);
  });

  it("shows it on the application, with the retention line counting from the decision", () => {
    render(
      <MemoryRouter initialEntries={["/careers/synthetic-lc18-role"]}>
        <JobApplyPage
          siteSettings={SETTINGS}
          apiBaseUrl="https://api.example.test"
          skipRemoteFetch
          initialJob={JOB}
          initialPlatformMode="preview"
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("careers-eeo-notice").textContent).toContain(
      "Synthetic Ambros equal opportunity words.",
    );
    expect(document.body.textContent).toContain(
      "We keep applications for 12 months after the date you apply, our hiring decision or the job posting closing, whichever is latest",
    );
  });

  it("starts from the §6.6 wording when the server hasn't sent one", () => {
    expect(DEFAULT_SITE_SETTINGS.eeo_statement).toMatch(
      /^Ambros Inc\. is an equal opportunity employer\./,
    );
    expect(DEFAULT_SITE_SETTINGS.eeo_statement).toContain(
      "honorably discharged veteran or military status",
    );
  });

  it("states the real applicant retention rule on the Privacy page (LC-16)", () => {
    render(
      <MemoryRouter initialEntries={["/privacy"]}>
        <PrivacyPage siteSettings={SETTINGS} />
      </MemoryRouter>,
    );
    const card = screen.getByTestId("privacy-applicant-retention").textContent ?? "";
    expect(card).toContain(
      "12 months after the date you applied, our hiring decision or the job posting closing, whichever is latest",
    );
    expect(card).toContain("Hiring someone else for the same job");
    expect(card).toContain("unless a legal hold applies");
    expect(document.body.textContent).not.toMatch(/at least 12 months/i);
  });
});
