import { AdminApiError } from "./api";
import { formatIsoForTimeZoneInput, parseTimeZoneInputToIso } from "./timezone";
import type {
  CareerFieldDefinition,
  CareerFieldType,
  JobApplicationClosedReason,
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

/** How a closed application ended (LC-16): each is the hiring decision its keep-until date counts from. */
export const DECISION_WORDS: Record<JobApplicationClosedReason, string> = {
  hired: "Hired",
  not_selected: "Not selected",
  withdrew: "Withdrew",
};

export const DECISIONS: JobApplicationClosedReason[] = ["hired", "not_selected", "withdrew"];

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
 * The server's own sentences about the questions ("The question "Date of Birth" can't be asked:
 * ..."), which name the question in plain words; null for any other error. Shown as they are,
 * since the general error wording would hide words like "ID".
 */
export function questionProblems(error: unknown): string | null {
  if (!(error instanceof AdminApiError) || !error.details) return null;
  const lines = [...(error.details.fields_json ?? []), ...(error.details.custom_fields_json ?? [])];
  return lines.length > 0 ? lines.join(" ") : null;
}

/** A question in an editor, with a screen-only id so React keeps each row's input. */
export type QuestionDraft = CareerFieldDefinition & { uid: string };

let nextUid = 0;
export function newUid(): string {
  nextUid += 1;
  return `q${nextUid}`;
}

export function withUids(questions: CareerFieldDefinition[]): QuestionDraft[] {
  return questions.map((q) => ({ ...q, uid: newUid() }));
}

/** "The question "Shift?"" or, before it has words, "Question 3". */
function questionName(question: CareerFieldDefinition, index: number): string {
  const label = question.label.trim();
  return label ? `The question "${label}"` : `Question ${index + 1}`;
}

/** Checked before saving: a saved question keeps its words, and a pick-from-a-list question needs choices, each one different. */
export function questionChoiceProblem(questions: CareerFieldDefinition[]): string | null {
  for (const [index, question] of questions.entries()) {
    // A saved question (it has a key) whose words were cleared would silently disappear.
    if (question.key && !question.label.trim()) {
      return `Question ${index + 1} needs words, or remove it if it should go.`;
    }
    if (question.field_type !== "select" || !question.label.trim()) continue;
    const choices = (question.options ?? []).map((o) => o.trim()).filter(Boolean);
    if (choices.length === 0) {
      return `${questionName(question, index)} needs at least one choice. Put each choice on its own line.`;
    }
    const lower = choices.map((c) => c.toLowerCase());
    if (new Set(lower).size !== lower.length) {
      return `${questionName(question, index)} lists the same choice twice.`;
    }
  }
  return null;
}

/** Questions with no words yet aren't saved or previewed; the screen-only id is dropped. */
export function filledQuestions(
  questions: Array<CareerFieldDefinition & { uid?: string }>,
): CareerFieldDefinition[] {
  return questions
    .filter((q) => q.label.trim().length > 0)
    .map((draft) => {
      const q: CareerFieldDefinition & { uid?: string } = { ...draft };
      delete q.uid;
      return {
        ...q,
        label: q.label.trim(),
        ...(q.field_type === "select"
          ? { options: (q.options ?? []).map((o) => o.trim()).filter(Boolean) }
          : {}),
      };
    });
}
