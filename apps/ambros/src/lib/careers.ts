import { getPublicApiBaseUrl } from "./siteSettings";

export type CareerFieldType =
  "text" | "textarea" | "select" | "checkbox" | "yes_no" | "number" | "date_month_year";

export interface CareerFieldDefinition {
  key: string;
  label: string;
  field_type: CareerFieldType;
  required: boolean;
  help_text?: string;
  options?: string[];
  section?: string;
}

export interface PublicJobBranch {
  id: number;
  slug: string;
  name: string;
  territory_code: string;
  timezone: string;
}

export interface PublicJobSummary {
  id: number;
  slug: string;
  title: string;
  department: string | null;
  employment_type: "full_time" | "part_time" | "seasonal" | "temporary";
  location_label: string | null;
  summary: string;
  compensation_note: string | null;
  published_at: string | null;
  closes_at: string | null;
  application_pdf_url: string;
  has_external_pdf: boolean;
  branch: PublicJobBranch;
}

export interface PublicJobDetail extends PublicJobSummary {
  responsibilities: string | null;
  qualifications: string | null;
  effective_fields: CareerFieldDefinition[];
}

export type FetchPublicJobsResult =
  | { status: "ok"; jobs: PublicJobSummary[]; departments: string[]; platformMode: string }
  | { status: "error"; message: string };

export type FetchPublicJobResult =
  | {
      status: "ok";
      job: PublicJobDetail;
      applicantPrivacyNotice: string;
      privacyNoticeVersion: string;
      platformMode: string;
    }
  | { status: "not_found" }
  | { status: "error"; message: string };

export interface SubmitJobApplicationInput {
  applicant_full_name: string;
  applicant_email: string;
  applicant_phone: string;
  applicant_address?: string;
  consent_attested: boolean;
  turnstile_token?: string;
  answers: Record<string, string | boolean | number>;
}

export interface SubmittedJobApplicationReceipt {
  public_reference: string;
  job_slug: string;
  job_title: string;
  branch_name: string;
  submitted_at: string;
  retain_until: string;
  preview_mode: boolean;
  confirmation_notice: string;
}

export type SubmitJobApplicationResult =
  | { status: "created"; application: SubmittedJobApplicationReceipt }
  | {
      status: "validation_error";
      message: string;
      details: Record<string, string[]>;
    }
  | { status: "rate_limited"; message: string }
  | { status: "error"; message: string };

export const CAREERS_UNAVAILABLE_MESSAGE = "Open positions are unavailable right now.";

export const EMPLOYMENT_TYPE_LABELS: Record<PublicJobSummary["employment_type"], string> = {
  full_time: "Full-Time",
  part_time: "Part-Time",
  seasonal: "Seasonal",
  temporary: "Temporary",
};

export function resolveJobPdfHref(
  job: Pick<PublicJobSummary, "application_pdf_url">,
  baseUrl: string = getPublicApiBaseUrl(),
): string {
  const path = job.application_pdf_url;
  if (/^https:\/\//i.test(path)) {
    return path;
  }
  if (!baseUrl) {
    return path;
  }
  return `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function fetchPublicJobs(options: {
  branchSlug?: string | null;
  department?: string | null;
  baseUrl?: string;
  signal?: AbortSignal;
}): Promise<FetchPublicJobsResult> {
  const baseUrl = options.baseUrl ?? getPublicApiBaseUrl();
  if (!baseUrl) {
    return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
  }

  const params = new URLSearchParams();
  if (options.branchSlug && options.branchSlug.trim().length > 0) {
    params.set("branch", options.branchSlug.trim().toLowerCase());
  }
  if (options.department && options.department.trim().length > 0) {
    params.set("department", options.department.trim());
  }
  const queryString = params.toString();
  const query = queryString ? `?${queryString}` : "";

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/jobs${query}`, {
      headers: { Accept: "application/json" },
      signal: options.signal,
    });
    if (!response.ok) {
      return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
    }

    const payload = (await response.json()) as {
      jobs?: PublicJobSummary[];
      departments?: string[];
      platform_mode?: string;
    };
    if (!Array.isArray(payload?.jobs)) {
      return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
    }

    const departments = Array.isArray(payload.departments)
      ? payload.departments.filter(
          (dept): dept is string => typeof dept === "string" && dept.trim().length > 0,
        )
      : Array.from(
          new Set(
            payload.jobs
              .map((job) => job.department?.trim() ?? "")
              .filter((dept) => dept.length > 0),
          ),
        ).sort((a, b) => a.localeCompare(b));

    return {
      status: "ok",
      jobs: payload.jobs,
      departments,
      platformMode: typeof payload.platform_mode === "string" ? payload.platform_mode : "preview",
    };
  } catch {
    return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
  }
}

export async function fetchPublicJob(
  slug: string,
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<FetchPublicJobResult> {
  const normalizedSlug = slug.trim().toLowerCase();
  if (!baseUrl) {
    return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
  }

  try {
    const response = await fetch(
      `${baseUrl}/api/v1/public/jobs/${encodeURIComponent(normalizedSlug)}`,
      {
        headers: { Accept: "application/json" },
        signal,
      },
    );
    if (response.status === 404) {
      return { status: "not_found" };
    }
    if (!response.ok) {
      return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
    }

    const payload = (await response.json()) as {
      job?: PublicJobDetail;
      applicant_privacy_notice?: string;
      privacy_notice_version?: string;
      platform_mode?: string;
    };
    if (!payload?.job) {
      return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
    }

    return {
      status: "ok",
      job: payload.job,
      applicantPrivacyNotice:
        payload.applicant_privacy_notice ??
        "Information submitted through Ambros Inc. employment applications is encrypted at rest and accessible only to authorized Human Resources staff.",
      privacyNoticeVersion: payload.privacy_notice_version ?? "2026-12-v1",
      platformMode: typeof payload.platform_mode === "string" ? payload.platform_mode : "preview",
    };
  } catch {
    return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
  }
}

export async function submitJobApplication(
  slug: string,
  input: SubmitJobApplicationInput,
  baseUrl: string = getPublicApiBaseUrl(),
): Promise<SubmitJobApplicationResult> {
  const normalizedSlug = slug.trim().toLowerCase();
  if (!baseUrl) {
    return {
      status: "error",
      message: "Online applications are temporarily unavailable. Please try again later.",
    };
  }

  try {
    const response = await fetch(
      `${baseUrl}/api/v1/public/jobs/${encodeURIComponent(normalizedSlug)}/applications`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(input),
      },
    );

    let body: Record<string, unknown> = {};
    try {
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }

    if (response.status === 201 && body.application && typeof body.application === "object") {
      return {
        status: "created",
        application: body.application as SubmittedJobApplicationReceipt,
      };
    }

    if (response.status === 429) {
      return {
        status: "rate_limited",
        message:
          typeof body.message === "string"
            ? body.message
            : "Too many submissions from this connection. Please wait a few minutes and try again.",
      };
    }

    if (response.status === 422) {
      return {
        status: "validation_error",
        message:
          typeof body.message === "string"
            ? body.message
            : "Please check the highlighted fields and try again.",
        details:
          body.details && typeof body.details === "object"
            ? (body.details as Record<string, string[]>)
            : {},
      };
    }

    return {
      status: "error",
      message:
        typeof body.message === "string"
          ? body.message
          : "We could not submit your application right now. Please try again.",
    };
  } catch {
    return {
      status: "error",
      message: "Unable to reach the application server. Check your connection and try again.",
    };
  }
}
