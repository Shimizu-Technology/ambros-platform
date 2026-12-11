import { useId } from "react";
import { TriangleAlert } from "lucide-react";
import {
  ALT_TEXT_MAX,
  APPROVAL_NOTE_MAX,
  CLEARING_OWNER_ANSWERS,
  type AnswerErrors,
  type ConflictWarnings,
  type OwnerAnswer,
  type PhotoAnswers,
} from "../lib/mediaAnswers";
import { Field, SegmentedControl, TextArea, TextInput, type SegmentOption } from "../ui";

/**
 * Why the answer above means the photo can't go where it's meant to (slice M-Q0), shown the
 * moment the answer is given, before anything uploads.
 */
function SpotWarning({ text, name, id }: { text: string; name: string; id?: string }) {
  return (
    <p
      id={id}
      role="status"
      data-testid={`answer-warning-${name}`}
      className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[15px] text-amber-950"
    >
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

interface QuestionProps<T extends string> {
  question: string;
  help?: string;
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  error?: string;
  warning?: string;
  disabled?: boolean;
  name: string;
}

/** One plain question with big answer buttons (a radio group), its help, warning and error. */
function Question<T extends string>({
  question,
  help,
  options,
  value,
  onChange,
  error,
  warning,
  disabled,
  name,
}: QuestionProps<T>) {
  const id = useId();
  // The help, the spot warning and the error are read out with the question's answers.
  const describedBy = [
    help ? `${id}-help` : null,
    warning ? `${id}-warning` : null,
    error ? `${id}-error` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="space-y-1.5" data-question={name}>
      <p id={`${id}-q`} className="text-sm font-semibold text-neutral-800">
        {question}
      </p>
      {help && (
        <p id={`${id}-help`} className="text-sm text-neutral-600">
          {help}
        </p>
      )}
      <SegmentedControl
        label={question}
        name={name}
        options={options}
        value={value}
        onChange={onChange}
        disabled={disabled}
        describedBy={describedBy}
        invalid={Boolean(error)}
      />
      {warning && <SpotWarning text={warning} name={name} id={`${id}-warning`} />}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

const YES_NO = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
] as const;

const NOT_SURE_MINORS_HELP =
  "Photos where someone might be under 21 can't go on any of our pages. Choose “Not sure” only if you'll check the photo later.";

export interface MediaAnswersFieldsProps {
  answers: PhotoAnswers;
  onChange: (next: PhotoAnswers) => void;
  errors: AnswerErrors;
  /** media.rights: may choose the owner answers that clear a photo for the live site. */
  canClearRights: boolean;
  /** The owner answer already saved (an edit keeps a cleared answer selectable). */
  savedOwner?: OwnerAnswer;
  disabled?: boolean;
  /** Why these answers can't go in the photo's spot, by question (the upload check, slice M-Q0). */
  warnings?: ConflictWarnings;
  /** The spot decides the website (a Rewards item is always Current Guam): don't ask. */
  hideSite?: boolean;
  /** The description was filled in from the record the photo is for. */
  altPrefilled?: boolean;
  /**
   * The description's question when it's shared by several photos (slice M-Q1: "What's in these
   * photos?"), and its help.
   */
  altLabel?: string;
  altHelp?: string;
}

/**
 * The plain questions about a photo, for the upload dialog and the detail panel. Answers map to
 * the API's fields in lib/mediaAnswers.ts; staff never see those names. The questions that can
 * stop a photo going somewhere come first, then who owns it, then the description and credit.
 */
export function MediaAnswersFields({
  answers,
  onChange,
  errors,
  canClearRights,
  savedOwner,
  disabled,
  warnings = {},
  hideSite = false,
  altPrefilled = false,
  altLabel = "Describe the photo for people who can't see it",
  altHelp,
}: MediaAnswersFieldsProps) {
  const set = <K extends keyof PhotoAnswers>(key: K, value: PhotoAnswers[K]) =>
    onChange({ ...answers, [key]: value });
  // A rights holder's decision ("We have permission", a recorded supplier approval) stays theirs:
  // without media.rights the answer can't be chosen, and a saved one can't be left (slice M-Rights).
  const savedDecision =
    !canClearRights && savedOwner !== undefined && CLEARING_OWNER_ANSWERS.has(savedOwner);
  const ownerLocked = (value: OwnerAnswer) =>
    !canClearRights &&
    ((CLEARING_OWNER_ANSWERS.has(value) && savedOwner !== value) ||
      (savedDecision && value !== savedOwner));
  // A warning about a question that isn't on screen shows above the questions instead.
  const general = [
    warnings.photo,
    hideSite ? warnings.site : undefined,
    answers.people === "yes" ? undefined : warnings.minors,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="space-y-5">
      {general && <SpotWarning text={general} name="photo" />}

      <Question
        name="people"
        question="Are there people in the photo?"
        options={[
          { value: "yes", label: "Yes" },
          { value: "no", label: "No people" },
        ]}
        value={answers.people}
        onChange={(value) => set("people", value)}
        error={errors.people}
        disabled={disabled}
      />

      {answers.people === "yes" && (
        <Question
          name="minors"
          question="Could anyone in it be under 21?"
          help={NOT_SURE_MINORS_HELP}
          options={[...YES_NO, { value: "not_sure", label: "Not sure" }]}
          value={answers.minors}
          onChange={(value) => set("minors", value)}
          error={errors.minors}
          warning={warnings.minors}
          disabled={disabled}
        />
      )}

      <Question
        name="alcohol"
        question="Does this photo show alcohol?"
        help="Beer, wine or liquor, or their logos or packaging."
        options={[...YES_NO]}
        value={answers.alcohol}
        onChange={(value) => set("alcohol", value)}
        error={errors.alcohol}
        warning={warnings.alcohol}
        disabled={disabled}
      />

      <Question
        name="tobacco"
        question="Does it show tobacco or vaping?"
        options={[...YES_NO]}
        value={answers.tobacco}
        onChange={(value) => set("tobacco", value)}
        error={errors.tobacco}
        warning={warnings.tobacco}
        disabled={disabled}
      />

      {!hideSite && (
        <Question
          name="site"
          question="Which website is this photo for?"
          options={[
            { value: "ambros", label: "Ambros" },
            { value: "current", label: "Current Guam" },
          ]}
          value={answers.site}
          onChange={(value) => set("site", value)}
          error={errors.site}
          warning={warnings.site}
          disabled={disabled}
        />
      )}

      {answers.site !== "current" && (
        <Question
          name="old-photo"
          question="Is this an old photo for the history pages?"
          options={[...YES_NO]}
          value={answers.oldPhoto}
          onChange={(value) => set("oldPhoto", value)}
          error={errors.oldPhoto}
          disabled={disabled}
        />
      )}

      <Question
        name="owner"
        question="Who owns this photo?"
        help={
          savedDecision
            ? "The Owner or a marketing lead decided this. Only they can change who owns this photo."
            : canClearRights
              ? "Choose “Ambros” for photos our own staff took."
              : "Choose “Ambros” for photos our own staff took. Only the Owner or a marketing lead can choose “We have permission” or “Supplier photo, approved”. If it's someone else's photo, choose “Not sure” and they'll check it."
        }
        options={[
          { value: "ambros", label: "Ambros", disabled: ownerLocked("ambros") },
          {
            value: "permission",
            label: "We have permission",
            disabled: ownerLocked("permission"),
          },
          {
            value: "supplier",
            label: "Supplier photo – needs their approval",
            disabled: ownerLocked("supplier"),
          },
          {
            value: "supplier_approved",
            label: "Supplier photo, approved",
            disabled: ownerLocked("supplier_approved"),
          },
          { value: "not_sure", label: "Not sure", disabled: ownerLocked("not_sure") },
        ]}
        value={answers.owner}
        onChange={(value) => set("owner", value)}
        error={errors.owner}
        warning={warnings.owner}
        disabled={disabled}
      />

      {answers.owner === "supplier_approved" && (
        <Field
          label="How did the supplier approve it? (optional)"
          help={`For example: “AB InBev email, 12 Dec, J. Santos”. ${answers.approvalNote.trim().length} of ${APPROVAL_NOTE_MAX} letters.`}
          error={errors.approvalNote}
        >
          <TextInput
            value={answers.approvalNote}
            maxLength={APPROVAL_NOTE_MAX + 50}
            disabled={disabled || !canClearRights}
            onChange={(event) => set("approvalNote", event.target.value)}
            data-testid="approval-note"
          />
        </Field>
      )}

      <Field
        label={altLabel}
        help={`${
          altHelp ??
          (altPrefilled
            ? "We filled this in for you. Change it if the photo shows more."
            : "For example: “Three warehouse staff loading a truck at the Harmon warehouse.”")
        } ${answers.altText.trim().length} of ${ALT_TEXT_MAX} letters.`}
        error={errors.altText}
      >
        <TextArea
          rows={3}
          maxLength={ALT_TEXT_MAX + 50}
          value={answers.altText}
          disabled={disabled}
          onChange={(event) => set("altText", event.target.value)}
        />
      </Field>

      <Field
        label="Photo credit (optional)"
        help="Who took the photo, if they should be named."
        error={errors.credit}
      >
        <TextInput
          value={answers.credit}
          disabled={disabled}
          onChange={(event) => set("credit", event.target.value)}
        />
      </Field>
    </div>
  );
}

/** The answers as plain sentences, for people who can look but not change them. */
export function MediaAnswersSummary({ answers }: { answers: PhotoAnswers }) {
  const yesNo = (value: string) => (value === "yes" ? "Yes" : value === "no" ? "No" : "Not sure");
  const owner: Record<string, string> = {
    ambros: "Ambros",
    permission: "We have permission",
    supplier: "Supplier photo – needs their approval",
    supplier_approved: "Supplier photo, approved",
    not_sure: "Not sure",
  };
  const rows: [string, string][] = [
    ["Description", answers.altText],
    ["Photo credit", answers.credit || "None"],
    ["Website", answers.site === "current" ? "Current Guam" : "Ambros"],
    ...(answers.site === "current"
      ? []
      : ([["Old photo for the history pages", yesNo(answers.oldPhoto)]] as [string, string][])),
    ["Shows alcohol or tobacco", yesNo(answers.alcohol)],
    ["Anyone could be under 21", answers.people === "no" ? "No people" : yesNo(answers.minors)],
    ["Who owns it", owner[answers.owner] ?? "Not sure"],
    ...(answers.owner === "supplier_approved" && answers.approvalNote
      ? ([["How the supplier approved it", answers.approvalNote]] as [string, string][])
      : []),
  ];
  return (
    <dl className="grid gap-x-4 gap-y-2 text-[15px] sm:grid-cols-[minmax(0,14rem)_1fr]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="font-semibold text-neutral-800">{term}</dt>
          <dd className="min-w-0 break-words text-neutral-700">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
