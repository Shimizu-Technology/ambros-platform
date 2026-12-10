import { useId } from "react";
import {
  ALT_TEXT_MAX,
  CLEARING_OWNER_ANSWERS,
  type AnswerErrors,
  type OwnerAnswer,
  type PhotoAnswers,
} from "../lib/mediaAnswers";
import { Field, SegmentedControl, TextArea, TextInput, type SegmentOption } from "../ui";

interface QuestionProps<T extends string> {
  question: string;
  help?: string;
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  error?: string;
  disabled?: boolean;
  name: string;
}

/** One plain question with big answer buttons (a radio group), its help and its error. */
function Question<T extends string>({
  question,
  help,
  options,
  value,
  onChange,
  error,
  disabled,
  name,
}: QuestionProps<T>) {
  const id = useId();
  return (
    <div className="space-y-1.5" data-question={name}>
      <p id={`${id}-q`} className="text-sm font-semibold text-neutral-800">
        {question}
      </p>
      {help && <p className="text-sm text-neutral-600">{help}</p>}
      <SegmentedControl
        label={question}
        name={name}
        options={options}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
      {error && (
        <p role="alert" className="text-sm font-medium text-red-700">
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

export interface MediaAnswersFieldsProps {
  answers: PhotoAnswers;
  onChange: (next: PhotoAnswers) => void;
  errors: AnswerErrors;
  /** media.rights: may choose the owner answers that clear a photo for the live site. */
  canClearRights: boolean;
  /** The owner answer already saved (an edit keeps a cleared answer selectable). */
  savedOwner?: OwnerAnswer;
  disabled?: boolean;
}

/**
 * The plain questions about a photo, for the upload dialog and the detail panel. Answers map to
 * the API's fields in lib/mediaAnswers.ts; staff never see those names.
 */
export function MediaAnswersFields({
  answers,
  onChange,
  errors,
  canClearRights,
  savedOwner,
  disabled,
}: MediaAnswersFieldsProps) {
  const set = <K extends keyof PhotoAnswers>(key: K, value: PhotoAnswers[K]) =>
    onChange({ ...answers, [key]: value });
  const ownerLocked = (value: OwnerAnswer) =>
    !canClearRights && CLEARING_OWNER_ANSWERS.has(value) && savedOwner !== value;

  return (
    <div className="space-y-5">
      <Field
        label="Describe the photo for people who can't see it"
        help={`For example: "Three warehouse staff loading a truck at the Harmon warehouse." ${answers.altText.trim().length} of ${ALT_TEXT_MAX} letters.`}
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

      <Question
        name="site"
        question="Which website is this photo for?"
        options={[
          { value: "ambros", label: "Ambros" },
          { value: "current", label: "Current Guam" },
        ]}
        value={answers.site}
        onChange={(value) => onChange({ ...answers, site: value, oldPhoto: answers.oldPhoto })}
        error={errors.site}
        disabled={disabled}
      />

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
        name="alcohol"
        question="Does this photo show alcohol?"
        help="Beer, wine or liquor, or their logos or packaging."
        options={[...YES_NO]}
        value={answers.alcohol}
        onChange={(value) => set("alcohol", value)}
        error={errors.alcohol}
        disabled={disabled}
      />

      <Question
        name="tobacco"
        question="Does it show tobacco or vaping?"
        options={[...YES_NO]}
        value={answers.tobacco}
        onChange={(value) => set("tobacco", value)}
        error={errors.tobacco}
        disabled={disabled}
      />

      <Question
        name="minors"
        question="Could anyone in it be under 21?"
        help="If you're not sure, the photo stays off pages that can't show young people."
        options={[...YES_NO, { value: "not_sure", label: "Not sure" }]}
        value={answers.minors}
        onChange={(value) => set("minors", value)}
        error={errors.minors}
        disabled={disabled}
      />

      <Question
        name="owner"
        question="Who owns this photo?"
        help={
          canClearRights
            ? undefined
            : "Only the Owner or a marketing lead can choose “Ambros” or “We have permission”, because that clears the photo for the live site. Choose “Not sure” and they'll check it."
        }
        options={[
          { value: "ambros", label: "Ambros", disabled: ownerLocked("ambros") },
          {
            value: "permission",
            label: "We have permission",
            disabled: ownerLocked("permission"),
          },
          { value: "supplier", label: "Supplier photo – needs their approval" },
          { value: "not_sure", label: "Not sure" },
        ]}
        value={answers.owner}
        onChange={(value) => set("owner", value)}
        error={errors.owner}
        disabled={disabled}
      />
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
    ["Anyone could be under 21", yesNo(answers.minors)],
    ["Who owns it", owner[answers.owner] ?? "Not sure"],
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
