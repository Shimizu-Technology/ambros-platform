import { DEFAULT_SITE_SETTINGS, getPublicApiBaseUrl } from "./siteSettings";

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
  qualifications?: string | null;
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
  /** A fingerprint of the questions; sent back on submit so a changed form is noticed. */
  form_version?: string;
}

export type FetchPublicJobsResult =
  | { status: "ok"; jobs: PublicJobSummary[]; departments: string[]; platformMode: string }
  | { status: "error"; message: string };

export type FetchPublicJobResult =
  | {
      status: "ok";
      job: PublicJobDetail;
      applicantPrivacyNotice: string;
      /** The notice's version on the server (sent back on submit); undefined if the API sent none. */
      privacyNoticeVersion?: string;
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
  upload_token?: string;
  upload_tokens?: string[];
  answers: Record<string, string | boolean | number>;
  form_version?: string;
  /** The applicant notice version this page showed; the server refuses a stale one (409). */
  privacy_notice_version?: string;
}

export interface AttachedDocumentSummary {
  id: number;
  filename: string;
  content_type: string;
  byte_size: number;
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
  documents_count?: number;
  documents?: AttachedDocumentSummary[];
}

export interface PresignedUploadInstruction {
  url: string;
  fields: Record<string, string>;
}

export type RequestJobUploadTokenResult =
  | {
      status: "created";
      uploadToken: string;
      expiresAt: string;
      filename: string;
      contentType: string;
      upload: PresignedUploadInstruction;
    }
  | { status: "validation_error"; message: string }
  | { status: "rate_limited"; message: string }
  | { status: "error"; message: string };

export type UploadPresignedDocumentResult = { status: "ok" } | { status: "error"; message: string };

export type DocumentFileValidationResult =
  { valid: true; contentType: string } | { valid: false; message: string };

export const MAX_APPLICANT_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const ACCEPTED_DOCUMENT_INPUT_ATTR = ".pdf,.docx,.jpg,.jpeg,.png,.heic,.heif";

const ALLOWED_DOCUMENT_TYPES: Record<string, { canonicalMime: string; acceptedMimes: string[] }> = {
  ".pdf": {
    canonicalMime: "application/pdf",
    acceptedMimes: ["application/pdf"],
  },
  ".docx": {
    canonicalMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    acceptedMimes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  },
  ".jpg": {
    canonicalMime: "image/jpeg",
    acceptedMimes: ["image/jpeg"],
  },
  ".jpeg": {
    canonicalMime: "image/jpeg",
    acceptedMimes: ["image/jpeg"],
  },
  ".png": {
    canonicalMime: "image/png",
    acceptedMimes: ["image/png"],
  },
  ".heic": {
    canonicalMime: "image/heic",
    acceptedMimes: ["image/heic", "image/heif"],
  },
  ".heif": {
    canonicalMime: "image/heif",
    acceptedMimes: ["image/heif", "image/heic"],
  },
};

export function validateApplicantDocumentFile(file: File): DocumentFileValidationResult {
  const trimmedName = file.name.trim();
  const dotIdx = trimmedName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? trimmedName.slice(dotIdx).toLowerCase() : "";

  if (ext === ".doc") {
    return {
      valid: false,
      message:
        "Legacy .doc files are not accepted. Please upload a PDF, DOCX, JPG, PNG, or HEIC file.",
    };
  }

  const spec = ALLOWED_DOCUMENT_TYPES[ext];
  if (!spec) {
    return {
      valid: false,
      message: "Unsupported file format. Please choose a PDF, DOCX, JPG, PNG, or HEIC file.",
    };
  }

  if (file.size < 1) {
    return {
      valid: false,
      message: "This file is empty. Please choose a valid document between 1 byte and 10 MB.",
    };
  }

  if (file.size > MAX_APPLICANT_DOCUMENT_BYTES) {
    return {
      valid: false,
      message: "This file exceeds the 10 MB limit. Please upload a smaller file.",
    };
  }

  const rawType = (file.type || "").trim().toLowerCase().split(";")[0]?.trim() ?? "";
  if (!rawType || rawType === "application/octet-stream") {
    return { valid: true, contentType: spec.canonicalMime };
  }

  if (!spec.acceptedMimes.includes(rawType)) {
    return {
      valid: false,
      message:
        "This file's type does not match its extension. Please choose a valid PDF, DOCX, JPG, PNG, or HEIC file.",
    };
  }

  return { valid: true, contentType: rawType };
}

export function formatDocumentByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type SubmitJobApplicationResult =
  | { status: "created"; application: SubmittedJobApplicationReceipt }
  | {
      status: "validation_error";
      message: string;
      details: Record<string, string[]>;
    }
  | { status: "rate_limited"; message: string }
  // HR changed the questions after this page loaded (409 form_changed).
  | { status: "form_changed"; message: string }
  // The applicant privacy notice changed after this page loaded (409 notice_changed).
  | {
      status: "notice_changed";
      message: string;
      applicantPrivacyNotice: string | null;
      privacyNoticeVersion: string | null;
    }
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

// A preview build can still read the previous API until the stored notes are corrected.
const sampleNotes = new Map([
  ["merchandiser-guam-hq", "Full-time with island health benefits and paid leave."],
  ["marketing-technician-guam-hq", "Full-time with on-the-job training and benefits."],
  ["warehouse-driver-guam-hq", "Full-time with benefits."],
  ["synthetic-warehouse-associate-guam", "Competitive hourly pay with island benefits package"],
]);

function publicJob<T extends PublicJobSummary>(job: T): T {
  return sampleNotes.get(job.slug) === job.compensation_note
    ? { ...job, compensation_note: null }
    : job;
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
      jobs: payload.jobs.map(publicJob),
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
      job: publicJob(payload.job),
      applicantPrivacyNotice:
        payload.applicant_privacy_notice ?? DEFAULT_SITE_SETTINGS.applicant_privacy_notice,
      // No guessed default: a wrong version would make the server refuse the application.
      privacyNoticeVersion:
        typeof payload.privacy_notice_version === "string"
          ? payload.privacy_notice_version
          : undefined,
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

    if (response.status === 409 && body.code === "form_changed") {
      return {
        status: "form_changed",
        message:
          typeof body.message === "string"
            ? body.message
            : "This form was updated. Please check your answers.",
      };
    }

    if (response.status === 409 && body.code === "notice_changed") {
      return {
        status: "notice_changed",
        message:
          typeof body.message === "string"
            ? body.message
            : "Our applicant privacy notice changed. Please read it and confirm again.",
        applicantPrivacyNotice:
          typeof body.applicant_privacy_notice === "string" ? body.applicant_privacy_notice : null,
        privacyNoticeVersion:
          typeof body.privacy_notice_version === "string" ? body.privacy_notice_version : null,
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

export async function requestJobUploadToken(
  slug: string,
  input: { filename: string; content_type: string; byte_size: number },
  baseUrl: string = getPublicApiBaseUrl(),
): Promise<RequestJobUploadTokenResult> {
  const normalizedSlug = slug.trim().toLowerCase();
  if (!baseUrl) {
    return {
      status: "error",
      message: "Document uploads are temporarily unavailable. Please try again later.",
    };
  }

  try {
    const response = await fetch(
      `${baseUrl}/api/v1/public/jobs/${encodeURIComponent(normalizedSlug)}/upload_tokens`,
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

    if (
      response.status === 201 &&
      typeof body.upload_token === "string" &&
      body.upload &&
      typeof body.upload === "object"
    ) {
      const upload = body.upload as { url?: unknown; fields?: unknown };
      if (
        typeof upload.url === "string" &&
        upload.fields &&
        typeof upload.fields === "object" &&
        !Array.isArray(upload.fields)
      ) {
        return {
          status: "created",
          uploadToken: body.upload_token,
          expiresAt: typeof body.expires_at === "string" ? body.expires_at : "",
          filename: typeof body.filename === "string" ? body.filename : input.filename,
          contentType:
            typeof body.content_type === "string" ? body.content_type : input.content_type,
          upload: {
            url: upload.url,
            fields: upload.fields as Record<string, string>,
          },
        };
      }
    }

    if (response.status === 429) {
      return {
        status: "rate_limited",
        message:
          typeof body.message === "string"
            ? body.message
            : "Too many upload attempts. Please wait a few minutes and try again.",
      };
    }

    if (response.status === 422) {
      return {
        status: "validation_error",
        message:
          typeof body.message === "string"
            ? body.message
            : "Please upload a valid PDF, DOCX, JPG, PNG, or HEIC file up to 10 MB.",
      };
    }

    return {
      status: "error",
      message:
        typeof body.message === "string"
          ? body.message
          : "Document uploads are temporarily unavailable. You can still submit your application without a file.",
    };
  } catch {
    return {
      status: "error",
      message: "Unable to start document upload. Check your connection and try again.",
    };
  }
}

export async function uploadFileToPresignedPost(
  upload: PresignedUploadInstruction,
  file: File,
): Promise<UploadPresignedDocumentResult> {
  try {
    const formData = new FormData();
    for (const [key, value] of Object.entries(upload.fields)) {
      formData.append(key, value);
    }
    // AWS S3 presigned POST requires the file field to be appended last.
    formData.append("file", file);

    const response = await fetch(upload.url, {
      method: "POST",
      body: formData,
    });

    if (!response.ok) {
      return {
        status: "error",
        message: "The file could not be uploaded to secure storage. Please try again.",
      };
    }

    return { status: "ok" };
  } catch {
    return {
      status: "error",
      message: "Could not complete the file upload. Check your connection and try again.",
    };
  }
}

const APPLICANT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Client-side check of every required field; keys match the API's error `details`. */
export function validateApplication({
  fullName,
  email,
  phone,
  answers,
  consentAttested,
  fields,
}: {
  fullName: string;
  email: string;
  phone: string;
  answers: Record<string, string | boolean>;
  consentAttested: boolean;
  fields: CareerFieldDefinition[];
}): Record<string, string[]> {
  const errors: Record<string, string[]> = {};

  if (!fullName.trim()) errors.applicant_full_name = ["Enter your full name."];

  const trimmedEmail = email.trim();
  if (!trimmedEmail) {
    errors.applicant_email = ["Enter your email address so HR can reply."];
  } else if (!APPLICANT_EMAIL_PATTERN.test(trimmedEmail)) {
    errors.applicant_email = ["Enter a valid email address, for example name@example.com."];
  }

  const phoneDigits = phone.replace(/\D/g, "");
  if (!phone.trim()) {
    errors.applicant_phone = ["Enter a phone number HR can call."];
  } else if (phoneDigits.length < 7) {
    errors.applicant_phone = ["Enter a full phone number, including the area code."];
  }

  for (const field of fields) {
    if (!field.required) continue;
    const value = answers[field.key];
    let missing: boolean;
    if (field.field_type === "checkbox") missing = value !== true;
    else if (field.field_type === "yes_no") missing = value !== "yes" && value !== "no";
    else missing = typeof value !== "string" || value.trim().length === 0;
    if (missing) {
      errors[`answers.${field.key}`] = [
        field.field_type === "yes_no"
          ? "Choose Yes or No."
          : field.field_type === "checkbox"
            ? "Check this box to continue."
            : field.field_type === "select"
              ? "Choose an option."
              : "Answer this question.",
      ];
    }
  }

  if (!consentAttested) {
    errors.consent_attested = ["Confirm you have read the applicant privacy notice."];
  }

  return errors;
}
