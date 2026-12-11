import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminApplicationFormTemplate,
  AdminJobApplication,
  AdminJobPosting,
  AdminJobPostingInput,
  CareerFieldDefinition,
} from "../types/admin";

// Synthetic careers data for the harness (public repo: no real people). Mirrors the API's rules
// (slice C1-HR): applicant counts per job, Make a copy as a draft, no delete once people applied,
// name search across every page, the job filter, and forms that can't be deleted while an open
// or draft job uses them. e2e/admin-careers.spec.ts drives it.

const DAY = 24 * 60 * 60 * 1000;
const PER_PAGE = 25;
const T = "2026-12-08T00:00:00Z";
const BRANCHES = [
  { id: 1, slug: "guam", name: "Guam Branch", territory_code: "GU", timezone: "Pacific/Guam" },
  { id: 2, slug: "saipan", name: "Saipan Branch", territory_code: "MP", timezone: "Pacific/Guam" },
];

export interface CareerRequest {
  action:
    | "update_job"
    | "create_job"
    | "duplicate_job"
    | "delete_job"
    | "search"
    | "print_blank"
    | "paper_add";
  id?: number;
  payload?: unknown;
}

const STANDARD_QUESTIONS: CareerFieldDefinition[] = [
  { key: "work_weekends", label: "Can you work weekends?", field_type: "yes_no", required: true },
  {
    key: "shift",
    label: "Which shift would you like?",
    field_type: "select",
    required: false,
    options: ["Day shift", "Night shift", "Either one"],
  },
  {
    key: "experience",
    label: "Tell us about your warehouse work",
    field_type: "textarea",
    required: false,
  },
];

function job(id: number, overrides: Partial<AdminJobPosting>): AdminJobPosting {
  return {
    publicly_visible: overrides.status === "open",
    id,
    branch_id: 1,
    branch_slug: "guam",
    branch_name: "Guam Branch",
    application_form_template_id: null,
    application_form_template_name: null,
    slug: `synthetic-job-${id}`,
    title: `Synthetic Job ${id}`,
    department: null,
    employment_type: "full_time",
    location_label: null,
    summary: "Synthetic summary.",
    responsibilities: null,
    qualifications: null,
    compensation_note: null,
    custom_fields_json: [],
    printable_pdf_url: null,
    application_pdf_url: `/api/v1/public/jobs/synthetic-job-${id}/application.pdf`,
    status: "open",
    published_at: T,
    closes_at: null,
    sort_order: 10,
    is_sample: false,
    created_at: T,
    updated_at: T,
    ...overrides,
  };
}

function seedApplications(now: number): AdminJobApplication[] {
  return Array.from({ length: 30 }, (_, index) => {
    const id = 100 + index;
    const target = index === 0;
    const jobId = index % 5 === 4 ? 3 : 1;
    // The target applied first, so with newest first it sits on page 2.
    const created = new Date(target ? now - 60 * DAY : now - (29 - index) * DAY).toISOString();
    return {
      id,
      public_reference: `APP-20261201-SYN${String(id).padStart(3, "0")}`,
      job_posting_id: jobId,
      job_slug: jobId === 1 ? "synthetic-warehouse-associate" : "synthetic-job-3",
      job_title:
        jobId === 1
          ? "Synthetic Warehouse Associate and Forklift Operator (Night Shift)"
          : "Synthetic Seasonal Merchandiser",
      branch_id: 1,
      branch_slug: "guam",
      branch_name: "Guam Branch",
      applicant_full_name: target ? "Synthetic Zephyrine Quintanilla" : `Synthetic Applicant ${id}`,
      applicant_email: target
        ? "zephyrine.quintanilla.long.synthetic.address@example.test"
        : `applicant-${id}@example.test`,
      applicant_phone: "+1 (671) 000-0457",
      applicant_address: null,
      answers_json: [
        {
          key: "work_weekends",
          label: "Can you work weekends?",
          field_type: "yes_no",
          required: true,
          answer: "yes",
        },
      ],
      consent_attested: true,
      consent_attested_at: created,
      privacy_notice_version: "2026-12-09-v1",
      status: index % 3 === 0 ? "new" : index % 3 === 1 ? "reviewing" : "closed",
      internal_notes: null,
      retain_until: new Date(Date.parse(created) + 365 * DAY).toISOString(),
      legal_hold: false,
      legal_hold_at: null,
      legal_hold_reason: null,
      reviewed_by_staff_user_id: null,
      reviewed_by_name: null,
      documents: target
        ? [
            {
              id: 900,
              filename: "synthetic-resume.pdf",
              content_type: "application/pdf",
              byte_size: 120_000,
              uploaded_at: created,
            },
          ]
        : [],
      created_at: created,
      updated_at: created,
    };
  });
}

export function createCareersMock(requests: CareerRequest[]): Partial<AdminApiClient> {
  let nextId = 50;
  // Made-up question keys never repeat (the API never reuses one either).
  let nextKey = 0;
  let jobs: AdminJobPosting[] = [
    job(1, {
      slug: "synthetic-warehouse-associate",
      title: "Synthetic Warehouse Associate and Forklift Operator (Night Shift)",
      department: "Warehouse & Logistics",
      location_label: "Synthetic Industrial Park, Guam",
      application_form_template_id: 1,
      application_form_template_name: "Standard Employment Application",
      application_pdf_url: "/api/v1/public/jobs/synthetic-warehouse-associate/application.pdf",
    }),
    job(2, {
      title: "Synthetic Delivery Driver",
      status: "draft",
      branch_id: 2,
      branch_name: "Saipan Branch",
      branch_slug: "saipan",
    }),
    job(3, {
      title: "Synthetic Seasonal Merchandiser",
      status: "closed",
      application_form_template_id: 1,
      application_form_template_name: "Standard Employment Application",
    }),
  ];
  let applications = seedApplications(Date.now());
  let templates: AdminApplicationFormTemplate[] = [
    {
      id: 1,
      branch_id: null,
      branch_slug: null,
      branch_name: null,
      slug: "standard-application",
      name: "Standard Employment Application",
      description: "The questions most jobs ask.",
      fields_json: STANDARD_QUESTIONS,
      active: true,
      created_at: T,
      updated_at: T,
    },
    {
      id: 2,
      branch_id: 2,
      branch_slug: "saipan",
      branch_name: "Saipan Branch",
      slug: "synthetic-unused-form",
      name: "Synthetic Unused Form",
      description: null,
      fields_json: [],
      active: true,
      created_at: T,
      updated_at: T,
    },
  ];

  const withCounts = (posting: AdminJobPosting): AdminJobPosting => {
    const mine = applications.filter((a) => a.job_posting_id === posting.id);
    return {
      ...posting,
      // As the API: open, and not past its last day to apply.
      publicly_visible:
        posting.status === "open" &&
        (!posting.closes_at || Date.parse(posting.closes_at) > Date.now()),
      applications_count: mine.length,
      new_applications_count: mine.filter((a) => a.status === "new").length,
    };
  };
  const withUsage = (form: AdminApplicationFormTemplate): AdminApplicationFormTemplate => {
    const using = jobs.filter((j) => j.application_form_template_id === form.id);
    return {
      ...form,
      jobs_count: using.length,
      active_jobs_count: using.filter((j) => j.status !== "closed").length,
    };
  };
  const templateRefs = () =>
    templates.map((t) => ({ id: t.id, slug: t.slug, name: t.name, branch_id: t.branch_id }));
  const apply = (posting: AdminJobPosting, payload: AdminJobPostingInput): AdminJobPosting => {
    const templateId =
      payload.application_form_template_id === undefined
        ? posting.application_form_template_id
        : payload.application_form_template_id;
    return {
      ...posting,
      ...payload,
      // As the API: a new job question gets a "job_" key.
      custom_fields_json: (payload.custom_fields_json ?? posting.custom_fields_json).map((f) => ({
        ...f,
        key: f.key || `job_q_${(nextKey += 1)}`,
      })),
      application_form_template_id: templateId,
      application_form_template_name: templates.find((t) => t.id === templateId)?.name ?? null,
      updated_at: new Date().toISOString(),
    } as AdminJobPosting;
  };
  // As the API: the printable application's address follows the job's own.
  const pdfFor = (slug: string) => `/api/v1/public/jobs/${slug}/application.pdf`;

  return {
    listJobPostings: async () => ({
      job_postings: jobs.map(withCounts),
      branches: BRANCHES,
      templates: templateRefs(),
      can_manage_all_branches: true,
    }),
    createJobPosting: async (payload) => {
      requests.push({ action: "create_job", payload });
      const branch = BRANCHES.find((b) => b.id === payload.branch_id) ?? BRANCHES[0]!;
      const id = ++nextId;
      const created = apply(
        job(id, {
          branch_id: branch.id,
          branch_name: branch.name,
          branch_slug: branch.slug,
          slug: `synthetic-new-job-${id}`,
          application_pdf_url: pdfFor(`synthetic-new-job-${id}`),
        }),
        payload,
      );
      jobs = [created, ...jobs];
      return { job_posting: withCounts(created) };
    },
    updateJobPosting: async (id, payload) => {
      requests.push({ action: "update_job", id, payload });
      const updated = apply(
        jobs.find((j) => j.id === id)!,
        payload,
      );
      jobs = jobs.map((j) => (j.id === id ? updated : j));
      return { job_posting: withCounts(updated) };
    },
    duplicateJobPosting: async (id) => {
      requests.push({ action: "duplicate_job", id });
      const source = jobs.find((j) => j.id === id)!;
      const copyId = ++nextId;
      const copy: AdminJobPosting = {
        ...source,
        id: copyId,
        // The API gives every copy its own address.
        slug: `${source.slug}-copy-${copyId}`,
        application_pdf_url: pdfFor(`${source.slug}-copy-${copyId}`),
        title: `${source.title} (copy)`,
        status: "draft",
        closes_at: null,
        published_at: null,
      };
      jobs = [copy, ...jobs];
      return { job_posting: withCounts(copy) };
    },
    deleteJobPosting: async (id) => {
      requests.push({ action: "delete_job", id });
      if (applications.some((a) => a.job_posting_id === id)) {
        throw new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "job_has_applications",
          message: "People have applied to this job, so it can't be deleted. Close it instead.",
        });
      }
      jobs = jobs.filter((j) => j.id !== id);
      return { deleted: true, id };
    },
    listJobApplications: async (options) => {
      let rows = [...applications].sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (options?.status) rows = rows.filter((a) => a.status === options.status);
      if (options?.jobPostingId)
        rows = rows.filter((a) => a.job_posting_id === options.jobPostingId);
      if (options?.source) rows = rows.filter((a) => (a.source ?? "online") === options.source);
      const query = options?.q?.trim().toLowerCase() ?? "";
      if (query) {
        requests.push({ action: "search", payload: query });
        const words = query.split(/\s+/);
        rows = rows.filter(
          (a) =>
            a.public_reference.toLowerCase().includes(query) ||
            words.every((w) => a.applicant_full_name.toLowerCase().includes(w)),
        );
      }
      const totalPages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
      const page = Math.min(Math.max(1, options?.page ?? 1), totalPages);
      return {
        job_applications: rows.slice((page - 1) * PER_PAGE, page * PER_PAGE),
        jobs: jobs.map((j) => ({
          id: j.id,
          title: j.title,
          status: j.status,
          branch_id: j.branch_id,
          branch_name: j.branch_name,
        })),
        meta: {
          page,
          per_page: PER_PAGE,
          total_count: rows.length,
          total_pages: totalPages,
          search: query ? { query, scan_limit: 2000, limited: false } : null,
        },
      };
    },
    downloadJobApplicationPdf: async (jobId, slug) => {
      requests.push({ action: "print_blank", id: jobId });
      return {
        blob: new Blob(["%PDF-1.4\nsynthetic-blank-form"], { type: "application/pdf" }),
        filename: `ambros-application-${slug}.pdf`,
        contentType: "application/pdf",
      };
    },
    getPaperApplicationForm: async (jobId) => {
      const found = jobs.find((j) => j.id === jobId)!;
      return {
        job: {
          id: found.id,
          title: found.title,
          branch_id: found.branch_id,
          branch_name: found.branch_name,
        },
        fields:
          found.application_form_template_id === 1 ? STANDARD_QUESTIONS : found.custom_fields_json,
        privacy_notice_version: "2026-12-v2",
      };
    },
    startPaperScanUpload: async (_jobId, file) => ({
      upload_token: `scan-${file.filename}`,
      filename: file.filename,
      content_type: file.contentType,
      upload: {
        url: "https://private-storage.example.test/upload",
        fields: { key: "incoming/scan" },
      },
    }),
    createPaperApplication: async (payload) => {
      requests.push({ action: "paper_add", payload });
      const found = jobs.find((j) => j.id === payload.job_posting_id)!;
      const id = ++nextId;
      const now = new Date().toISOString();
      const reference = `APP-20261212-PAPER${id}`;
      const created: AdminJobApplication = {
        ...applications[0]!,
        id,
        public_reference: reference,
        job_posting_id: found.id,
        job_slug: found.slug,
        job_title: found.title,
        branch_id: found.branch_id,
        branch_name: found.branch_name,
        applicant_full_name: payload.applicant_full_name,
        applicant_email: payload.applicant_email,
        applicant_phone: payload.applicant_phone,
        applicant_address: payload.applicant_address ?? null,
        answers_json: [],
        privacy_notice_version: payload.privacy_notice_version,
        source: "paper",
        entered_by_name: "Synthetic HR Manager",
        status: "new",
        documents: payload.scan_upload_tokens.map((token, index) => ({
          id: 5000 + id * 10 + index,
          filename: token.replace(/^scan-/, ""),
          content_type: "application/pdf",
          byte_size: 2048,
          uploaded_at: now,
        })),
        created_at: now,
        updated_at: now,
      };
      applications = [created, ...applications];
      return {
        job_application: {
          id,
          public_reference: reference,
          documents_count: created.documents!.length,
        },
      };
    },
    updateJobApplication: async (id, payload) => {
      const current = applications.find((a) => a.id === id)!;
      const updated: AdminJobApplication = {
        ...current,
        ...(payload.status ? { status: payload.status } : {}),
        ...(payload.internal_notes !== undefined ? { internal_notes: payload.internal_notes } : {}),
        ...(payload.legal_hold !== undefined
          ? {
              legal_hold: payload.legal_hold,
              legal_hold_at: payload.legal_hold ? new Date().toISOString() : null,
              legal_hold_reason: payload.legal_hold ? (payload.legal_hold_reason ?? null) : null,
            }
          : {}),
      };
      applications = applications.map((a) => (a.id === id ? updated : a));
      return { job_application: updated };
    },
    downloadJobApplicationDocument: async (_applicationId, _documentId, filename) => ({
      blob: new Blob(["%PDF-1.4\nsynthetic"], { type: "application/pdf" }),
      filename: filename ?? "synthetic-resume.pdf",
      contentType: "application/pdf",
    }),
    listApplicationFormTemplates: async () => ({
      application_form_templates: templates.map(withUsage),
      branches: BRANCHES,
      manageable_branches: BRANCHES,
      can_manage_global: true,
    }),
    createApplicationFormTemplate: async (payload) => {
      const id = ++nextId;
      const branch = BRANCHES.find((b) => b.id === payload.branch_id) ?? null;
      const created: AdminApplicationFormTemplate = {
        id,
        branch_id: branch?.id ?? null,
        branch_slug: branch?.slug ?? null,
        branch_name: branch?.name ?? null,
        slug: `synthetic-form-${id}`,
        name: payload.name ?? "",
        description: payload.description ?? null,
        fields_json: (payload.fields_json ?? []).map((f) => ({
          ...f,
          key: f.key || `q_${(nextKey += 1)}`,
        })),
        active: true,
        created_at: T,
        updated_at: T,
      };
      templates = [...templates, created];
      return { application_form_template: withUsage(created) };
    },
    updateApplicationFormTemplate: async (id, payload) => {
      const current = templates.find((t) => t.id === id)!;
      const updated: AdminApplicationFormTemplate = {
        ...current,
        ...(payload.name !== undefined ? { name: payload.name } : {}),
        ...(payload.description !== undefined ? { description: payload.description } : {}),
        ...(payload.fields_json
          ? {
              fields_json: payload.fields_json.map((f) => ({
                ...f,
                key: f.key || `q_${(nextKey += 1)}`,
              })),
            }
          : {}),
      };
      templates = templates.map((t) => (t.id === id ? updated : t));
      return { application_form_template: withUsage(updated) };
    },
    deleteApplicationFormTemplate: async (id) => {
      if ((withUsage(templates.find((t) => t.id === id)!).active_jobs_count ?? 0) > 0) {
        throw new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "template_in_use",
          message: "1 open or draft job uses this form, so it can't be deleted.",
        });
      }
      templates = templates.filter((t) => t.id !== id);
      jobs = jobs.map((j) =>
        j.application_form_template_id === id
          ? { ...j, application_form_template_id: null, application_form_template_name: null }
          : j,
      );
      return { deleted: true, id };
    },
  };
}
