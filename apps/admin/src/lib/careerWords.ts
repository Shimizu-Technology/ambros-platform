import { AdminApiError } from "./api";
import { formatIsoForTimeZoneInput, parseTimeZoneInputToIso } from "./timezone";
import type {
  CareerFieldDefinition,
  CareerFieldType,
  JobApplicationStatus,
  JobEmploymentType,
  JobPostingStatus,
} from "../types/admin";

// The words the Careers screens use (slice C1-HR), in one place so the lists, editors and tests
// agree. Staff never see stored values ("full_time", "yes_no"), field keys or web addresses.

export const GUAM_TIMEZONE = "Pacific/Guam";

export const JOB_STATUS_WORDS: Record<JobPostingStatus, string> = {
  draft: "Draft",
  open: "Open",
  closed: "Closed",
};

/** The status choices in the job editor, with what each one does. */
export const JOB_STATUS_CHOICES: Array<{ value: JobPostingStatus; label: string }> = [
  { value: "draft", label: "Draft (not on the website yet)" },
  { value: "open", label: "Open (on the website, taking applications)" },
  { value: "closed", label: "Closed (off the website)" },
];

export const EMPLOYMENT_WORDS: Record<JobEmploymentType, string> = {
  full_time: "Full time",
  part_time: "Part time",
  seasonal: "Seasonal",
  temporary: "Temporary",
};

export const APPLICATION_STATUS_WORDS: Record<JobApplicationStatus, string> = {
  new: "New",
  reviewing: "Reviewing",
  interview: "Interviewing",
  closed: "Closed",
};

export const APPLICATION_STATUSES: JobApplicationStatus[] = [
  "new",
  "reviewing",
  "interview",
  "closed",
];

export const FIELD_TYPE_WORDS: Record<CareerFieldType, string> = {
  yes_no: "Yes or no",
  text: "Short answer",
  textarea: "Long answer",
  select: "Pick one from a list",
  checkbox: "Tick box",
  number: "Number",
  date_month_year: "Month and year",
};

export const FIELD_TYPES = Object.keys(FIELD_TYPE_WORDS) as CareerFieldType[];

/** "Dec 9, 2026", the calendar day on the island (Guam unless a branch says otherwise). */
export function formatDay(iso: string | null | undefined, timeZone = GUAM_TIMEZONE): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** A saved closing time as the date input's value (YYYY-MM-DD) on the job's island. */
export function closingDateInput(iso: string | null, timeZone = GUAM_TIMEZONE): string {
  return formatIsoForTimeZoneInput(iso, timeZone).slice(0, 10);
}

/**
 * "Last day to apply" means through the end of that day on the job's island: 11:59:59 pm there.
 * An empty date clears it.
 */
export function closingDateToIso(date: string, timeZone = GUAM_TIMEZONE): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return parseTimeZoneInputToIso(`${date}T23:59:59`, timeZone);
}

export function isPast(iso: string | null, now: Date = new Date()): boolean {
  return iso !== null && new Date(iso).getTime() <= now.getTime();
}

/** "3 applied · 1 new", "Nobody has applied yet". */
export function applicantWords(total: number, fresh: number): string {
  if (total === 0) return "Nobody has applied yet";
  const applied = `${total} applied`;
  return fresh > 0 ? `${applied} · ${fresh} new` : applied;
}

/** "Used by 2 jobs", "Not used by any job". */
export function usedByWords(count: number): string {
  if (count === 0) return "Not used by any job";
  return count === 1 ? "Used by 1 job" : `Used by ${count} jobs`;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function documentTypeWord(contentType: string): string {
  switch (contentType) {
    case "application/pdf":
      return "PDF";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return "Word file";
    case "image/jpeg":
    case "image/png":
    case "image/heic":
    case "image/heif":
      return "Photo";
    default:
      return "File";
  }
}

export function documentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A question the server refused because it asks for something applicants must never be asked
 * (a Social Security number, a birth date, an ID number, a protected class), as one plain
 * sentence naming the question; null for any other error.
 */
export function refusedQuestionMessage(error: unknown): string | null {
  if (!(error instanceof AdminApiError) || !error.details) return null;
  const lines = [...(error.details.fields_json ?? []), ...(error.details.custom_fields_json ?? [])];
  const refused = lines.find((line) => line.includes("is not allowed"));
  if (!refused) return null;
  const label = /\('(.+?)'\)/.exec(refused)?.[1];
  const which = label ? `"${label}"` : "One of the questions";
  return `${which} can't be asked. We never ask applicants for a Social Security number, birth date, ID or bank number, or about age, race, religion, health or citizenship. Change or remove it.`;
}
/** Questions with no words yet aren't saved or previewed. */
export function filledQuestions(questions: CareerFieldDefinition[]): CareerFieldDefinition[] {
  return questions
    .filter((q) => q.label.trim().length > 0)
    .map((q) => ({
      ...q,
      label: q.label.trim(),
      ...(q.field_type === "select"
        ? { options: (q.options ?? []).map((o) => o.trim()).filter(Boolean) }
        : {}),
    }));
}
