import type {
  LibraryPhoto,
  MediaAnswersInput,
  MediaLicenseStatus,
  MediaQuestionKey,
  MediaSlotConflict,
  MediaUsageScope,
} from "../types/admin";

/**
 * The plain questions staff answer about a photo (slice M2), and how they map onto the fields the
 * API's safety rules read. Staff never see the field names; the API checks every answer again.
 */
export type YesNo = "yes" | "no" | "";
export type MinorsAnswer = "yes" | "no" | "not_sure" | "";
export type SiteAnswer = "ambros" | "current" | "";
export type OwnerAnswer =
  "ambros" | "permission" | "supplier" | "supplier_approved" | "not_sure" | "";

export interface PhotoAnswers {
  altText: string;
  credit: string;
  site: SiteAnswer;
  oldPhoto: YesNo;
  alcohol: YesNo;
  tobacco: YesNo;
  /** Are there people in the photo? "No" answers the under-21 question too (slice M-Q0). */
  people: YesNo;
  minors: MinorsAnswer;
  owner: OwnerAnswer;
  /** How the supplier's approval came in ("AB InBev email 12 Dec"), for "Supplier photo, approved". */
  approvalNote: string;
}

export const EMPTY_ANSWERS: PhotoAnswers = {
  altText: "",
  credit: "",
  site: "",
  oldPhoto: "",
  alcohol: "",
  tobacco: "",
  people: "",
  minors: "",
  owner: "",
  approvalNote: "",
};

export const ALT_TEXT_MAX = 250;
export const CREDIT_MAX = 200;
export const APPROVAL_NOTE_MAX = 300;

export const TOBACCO_REFUSAL =
  "We can't use photos that show tobacco or vaping on our websites. Choose a different photo.";
export const RIGHTS_ONLY_REASON =
  "Only the Owner or a marketing lead can choose this, because it clears the photo for the live site.";

/**
 * Owner answers that clear a photo on someone else's say-so: only media.rights may choose them.
 * "Ambros" isn't one: staff mark the photos Ambros took itself (slice M-Rights).
 */
export const CLEARING_OWNER_ANSWERS: ReadonlySet<OwnerAnswer> = new Set([
  "permission",
  "supplier_approved",
]);

/** What the saved fields say, as answers (a photo staff open again shows what they chose). */
export function answersFromPhoto(photo: LibraryPhoto): PhotoAnswers {
  const supplier = photo.needs_supplier_clearance;
  const owner: OwnerAnswer = supplier
    ? "supplier"
    : photo.supplier_approved_at
      ? "supplier_approved"
      : photo.license_status === "ambros_official"
        ? "ambros"
        : photo.license_status === "licensed"
          ? "permission"
          : "not_sure";
  return {
    altText: photo.alt_text ?? "",
    credit: photo.credit ?? "",
    site: photo.usage_scope === "current_guam" ? "current" : "ambros",
    oldPhoto: photo.usage_scope === "archival_corporate" ? "yes" : "no",
    alcohol:
      photo.depicts_alcohol_or_tobacco || photo.usage_scope === "gated_alcohol" ? "yes" : "no",
    tobacco: "no",
    // Whether a saved photo has people in it isn't stored: "Yes", with its under-21 answer.
    people: "yes",
    minors: photo.shows_minors ? "yes" : "no",
    owner,
    approvalNote: photo.supplier_approval_note ?? "",
  };
}

/** Where the photo may be used, worked out from the answers (never asked directly). */
export function usageScopeFor(answers: PhotoAnswers): MediaUsageScope {
  if (answers.site === "current") return "current_guam";
  if (answers.alcohol === "yes") return "gated_alcohol";
  if (answers.oldPhoto === "yes") return "archival_corporate";
  return "open_corporate";
}

/**
 * The license field for an owner answer. A supplier photo is "licensed" when someone who can
 * clear photos files it (the supplier's approval is still pending), otherwise "needs rights".
 */
export function licenseFor(owner: OwnerAnswer, canClearRights: boolean): MediaLicenseStatus {
  if (owner === "ambros") return "ambros_official";
  if (owner === "permission" || owner === "supplier_approved") return "licensed";
  if (owner === "supplier") return canClearRights ? "licensed" : "needs_rights";
  return "needs_rights";
}

type ApprovalInput = Pick<MediaAnswersInput, "supplier_approved" | "supplier_approval_note">;

/** The supplier's approval, sent beside the answers when they say "Supplier photo, approved". */
function approvalFields(answers: PhotoAnswers): ApprovalInput {
  return answers.owner === "supplier_approved"
    ? { supplier_approved: true, supplier_approval_note: answers.approvalNote.trim() || null }
    : {};
}

/** Every field the answers set, for a new photo. */
export function attributesFromAnswers(
  answers: PhotoAnswers,
  canClearRights: boolean,
): Required<Omit<MediaAnswersInput, "focal_point" | keyof ApprovalInput>> & ApprovalInput {
  return {
    ...approvalFields(answers),
    alt_text: answers.altText.trim(),
    credit: answers.credit.trim() || null,
    license_status: licenseFor(answers.owner, canClearRights),
    usage_scope: usageScopeFor(answers),
    depicts_alcohol_or_tobacco: answers.alcohol === "yes" || answers.tobacco === "yes",
    needs_supplier_clearance: answers.owner === "supplier",
    // No people: nobody under 21. "Not sure" counts as yes, so the photo can't go on any page.
    shows_minors: showsMinors(answers) ?? true,
  };
}

function showsMinors(answers: PhotoAnswers): boolean | null {
  if (answers.people === "no") return false;
  if (answers.people === "yes" && answers.minors) return answers.minors !== "no";
  return null;
}

/**
 * The answers given so far, as the fields the spot check reads (slice M-Q0). A field not decided
 * yet is left out, and the API reports a problem only if every answer still to come would have
 * it. Where the photo may be used is decided by the website, and on Ambros by the alcohol answer
 * too (the "old photo" answer never changes which spots fit).
 */
export function checkAttributesFromAnswers(
  answers: PhotoAnswers,
  canClearRights: boolean,
): MediaAnswersInput {
  const out: MediaAnswersInput = {};
  if (answers.site === "current" || (answers.site === "ambros" && answers.alcohol)) {
    out.usage_scope = usageScopeFor(answers);
  }
  if (answers.alcohol || answers.tobacco) {
    out.depicts_alcohol_or_tobacco = answers.alcohol === "yes" || answers.tobacco === "yes";
  }
  const minors = showsMinors(answers);
  if (minors !== null) out.shows_minors = minors;
  if (answers.owner) {
    out.license_status = licenseFor(answers.owner, canClearRights);
    out.needs_supplier_clearance = answers.owner === "supplier";
  }
  return out;
}

/** Where each spot warning shows: under its question, or above the questions ("photo"). */
export type ConflictWarnings = Partial<Record<MediaQuestionKey | "photo", string>>;

/**
 * The warnings by question. The API can't always tell alcohol from tobacco (a Current Guam photo
 * "shows alcohol or tobacco" either way), so when staff said No to alcohol and Yes to tobacco, an
 * alcohol warning goes under the tobacco question, where the answer that causes it is.
 */
export function conflictWarnings(
  conflicts: MediaSlotConflict[],
  answers?: Pick<PhotoAnswers, "alcohol" | "tobacco">,
): ConflictWarnings {
  const tobaccoOnly = answers?.alcohol !== "yes" && answers?.tobacco === "yes";
  const out: ConflictWarnings = {};
  for (const conflict of conflicts) {
    let key: MediaQuestionKey | "photo" = conflict.question ?? "photo";
    if (key === "alcohol" && tobaccoOnly) key = "tobacco";
    out[key] = out[key] ? `${out[key]} ${conflict.message}` : conflict.message;
  }
  return out;
}

const CONFLICT_QUESTIONS: ReadonlySet<string> = new Set([
  "minors",
  "alcohol",
  "tobacco",
  "site",
  "owner",
]);

/** A `slot_conflict` refusal's details ({ minors: [sentence] }) back as conflicts. */
export function conflictsFromDetails(
  details: Record<string, string[]> | undefined,
): MediaSlotConflict[] {
  return Object.entries(details ?? {}).flatMap(([key, messages]) =>
    messages.map((message) => ({
      question: CONFLICT_QUESTIONS.has(key) ? (key as MediaQuestionKey) : null,
      message,
      reasons: [],
    })),
  );
}

/** A record's name as the description to start from ("Synthetic Lager logo"), or "" without one. */
export function nameHint(name: string | null | undefined, template = "{name}"): string {
  const trimmed = (name ?? "").trim();
  // A function, so "$&" or "$1" in a name is kept as typed.
  return trimmed ? template.replace("{name}", () => trimmed) : "";
}

/**
 * Only the fields an edit changes, so saving a description never re-sends (or re-checks) a rights
 * answer nobody touched. A placeholder photo staff leave on "Not sure" stays a placeholder.
 */
export function changedAttributes(
  photo: LibraryPhoto,
  answers: PhotoAnswers,
  canClearRights: boolean,
): MediaAnswersInput {
  const before = answersFromPhoto(photo);
  const next = attributesFromAnswers(answers, canClearRights);
  const out: MediaAnswersInput = {};
  if (next.alt_text !== (photo.alt_text ?? "")) out.alt_text = next.alt_text;
  if ((next.credit ?? null) !== (photo.credit ?? null)) out.credit = next.credit;
  if (next.usage_scope !== photo.usage_scope) out.usage_scope = next.usage_scope;
  if (next.depicts_alcohol_or_tobacco !== photo.depicts_alcohol_or_tobacco) {
    out.depicts_alcohol_or_tobacco = next.depicts_alcohol_or_tobacco;
  }
  if (next.shows_minors !== Boolean(photo.shows_minors)) out.shows_minors = next.shows_minors;
  if (answers.owner !== before.owner) {
    if (next.license_status !== photo.license_status) out.license_status = next.license_status;
    if (next.needs_supplier_clearance !== photo.needs_supplier_clearance) {
      out.needs_supplier_clearance = next.needs_supplier_clearance;
    }
  }
  // A new approval, or a changed note on one already recorded, is recorded again (who and when).
  if (
    answers.owner === "supplier_approved" &&
    (before.owner !== "supplier_approved" ||
      answers.approvalNote.trim() !== (photo.supplier_approval_note ?? ""))
  ) {
    Object.assign(out, approvalFields(answers));
  } else if (before.owner === "supplier_approved" && answers.owner !== "supplier_approved") {
    out.supplier_approved = false;
  }
  return out;
}

export type AnswerErrors = Partial<Record<keyof PhotoAnswers, string>>;

const FILE_NAME = /(\.(jpe?g|png|webp|heic|heif|gif)$)|(^(img|dsc|pxl|photo)[_-]?\d+)/i;

/** Plain problems with the answers, one per question; empty when they can be sent. */
export function answerErrors(answers: PhotoAnswers): AnswerErrors {
  const errors: AnswerErrors = {};
  const alt = answers.altText.trim();
  if (!alt) errors.altText = "Describe the photo for someone who can't see it.";
  else if (alt.length > ALT_TEXT_MAX) {
    errors.altText = `Keep the description under ${ALT_TEXT_MAX} characters.`;
  } else if (FILE_NAME.test(alt)) {
    errors.altText = "Describe what's in the photo, not its file name.";
  }
  if (answers.credit.trim().length > CREDIT_MAX) {
    errors.credit = `Keep the credit under ${CREDIT_MAX} characters.`;
  }
  if (!answers.site) errors.site = "Choose which website the photo is for.";
  if (answers.site === "ambros" && !answers.oldPhoto) errors.oldPhoto = "Answer this question.";
  if (!answers.alcohol) errors.alcohol = "Answer this question.";
  if (!answers.tobacco) errors.tobacco = "Answer this question.";
  else if (answers.tobacco === "yes") errors.tobacco = TOBACCO_REFUSAL;
  if (!answers.people) errors.people = "Answer this question.";
  else if (answers.people === "yes" && !answers.minors) errors.minors = "Answer this question.";
  if (!answers.owner) errors.owner = "Choose who owns the photo.";
  if (
    answers.owner === "supplier_approved" &&
    answers.approvalNote.trim().length > APPROVAL_NOTE_MAX
  ) {
    errors.approvalNote = `Keep the note under ${APPROVAL_NOTE_MAX} characters.`;
  }
  return errors;
}

export type StatusTone = "neutral" | "success" | "warning" | "danger";

/** The one status chip a photo shows, in plain words. */
export function photoStatus(photo: LibraryPhoto): { label: string; tone: StatusTone } {
  switch (photo.status) {
    case "processing":
      return { label: "Processing", tone: "neutral" };
    case "refused":
      return { label: "Refused", tone: "danger" };
    case "archived":
      return { label: "Archived", tone: "neutral" };
    default:
      return photo.cleared_for_live
        ? { label: "Ready", tone: "success" }
        : { label: "Waiting for approval", tone: "warning" };
  }
}

/** The accept list for the file picker, and the types the API takes. */
export const PHOTO_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
export const MAX_PHOTO_BYTES = 26_214_400;

/**
 * The file's type as the API expects it, or a plain reason it can't be sent. Some browsers give
 * iPhone (HEIC) photos no type, so the name decides then.
 */
export function checkPhotoFile(
  file: Pick<File, "name" | "type" | "size">,
): { contentType: string } | { error: string } {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const allowed = new Set(Object.values(PHOTO_TYPES));
  const contentType = allowed.has(file.type) ? file.type : (PHOTO_TYPES[extension] ?? "");
  if (!contentType) return { error: "Upload a JPG, PNG, WebP or HEIC photo." };
  if (file.size <= 0) return { error: "This file is empty. Choose the photo again." };
  if (file.size > MAX_PHOTO_BYTES) return { error: "Photos can be up to 25 MB." };
  return { contentType };
}

/** "50% 40%" from a click inside an element, rounded to whole percents. */
export function focalPointFrom(x: number, y: number, width: number, height: number): string {
  const clamp = (value: number) => Math.min(100, Math.max(0, Math.round(value)));
  return `${clamp((x / width) * 100)}% ${clamp((y / height) * 100)}%`;
}

/** [x, y] percents from a stored focal point, or the middle. */
export function parseFocalPoint(value: string | null | undefined): [number, number] {
  const match = /^(\d{1,3})% (\d{1,3})%$/.exec(value ?? "");
  if (!match) return [50, 50];
  return [Number(match[1]), Number(match[2])];
}

/** The wait before the next upload status check: a little longer each time, up to `maxMs`. */
export function nextPollDelay(delay: number, maxMs: number): number {
  return Math.min(Math.round(delay * 1.5), maxMs);
}
