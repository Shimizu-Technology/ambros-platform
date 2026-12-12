import { useId } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { CareerFieldDefinition, CareerFieldType, FlaggedQuestion } from "../types/admin";
import {
  FIELD_TYPES,
  FIELD_TYPE_WORDS,
  filledQuestions,
  newUid,
  type QuestionDraft,
} from "../lib/careerWords";
import { Button, Field, IconButton, InlineStatus, Select, TextArea, TextInput } from "../ui";

/**
 * Saved questions that Guam law doesn't allow (LC-17): they were saved before the rule, so they're
 * shown here to change or remove. Nothing changes them for staff. `what` names the thing that asks
 * them ("This form", "This job").
 */
export function FlaggedQuestionsNotice({
  flagged,
  what,
  testId,
}: {
  flagged?: FlaggedQuestion[];
  what: string;
  testId?: string;
}) {
  if (!flagged || flagged.length === 0) return null;
  const one = flagged.length === 1;
  return (
    <InlineStatus tone="warning" data-testid={testId}>
      <p className="font-semibold">
        {what} has {one ? "a question" : `${flagged.length} questions`} Guam law doesn't allow.{" "}
        {one
          ? "This question isn't shown to applicants until you change it."
          : "These questions aren't shown to applicants until you change them."}
      </p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {flagged.map((question) => (
          <li key={`${question.source ?? "form"}-${question.key}`}>
            {question.reason}
            {question.source === "form" ? " (It's on this job's application form.)" : ""}
          </li>
        ))}
      </ul>
    </InlineStatus>
  );
}

// The questions on an application form (slice C1-HR): staff write the question and pick the kind
// of answer. Each question's key stays hidden: the server makes one from the words for a new
// question and keeps the existing one when a question is edited, so stored answers still match.

interface QuestionsEditorProps {
  questions: QuestionDraft[];
  onChange: (next: QuestionDraft[]) => void;
  /** "Questions on this form", "Extra questions for this job". */
  title: string;
  description?: string;
  disabled?: boolean;
}

function blankQuestion(): QuestionDraft {
  return { key: "", label: "", field_type: "yes_no", required: true, uid: newUid() };
}

export function QuestionsEditor({
  questions,
  onChange,
  title,
  description,
  disabled = false,
}: QuestionsEditorProps) {
  const idBase = useId();

  function update(index: number, patch: Partial<QuestionDraft>) {
    onChange(questions.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  }

  function move(index: number, by: -1 | 1) {
    const next = [...questions];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    onChange(next);
  }

  return (
    <fieldset className="m-0 min-w-0 space-y-3 border-0 p-0" disabled={disabled}>
      <legend className="text-base font-semibold text-neutral-950">{title}</legend>
      <p className="text-sm text-neutral-600">
        {description ??
          "We never let a form ask for a Social Security number, birth date, ID or bank number, or about age, race, religion, health or citizenship."}
      </p>
      {questions.length === 0 ? (
        <p className="text-[15px] text-neutral-700">No questions yet.</p>
      ) : (
        <ol className="space-y-3">
          {questions.map((question, index) => {
            const id = `${idBase}-${index}`;
            const number = index + 1;
            return (
              <li
                key={question.uid}
                data-testid="question-editor"
                className="space-y-3 rounded-lg border border-hairline bg-white p-3 sm:p-4"
              >
                <Field label={`Question ${number}`} id={`${id}-label`}>
                  <TextInput
                    value={question.label}
                    maxLength={160}
                    onChange={(e) => update(index, { label: e.target.value })}
                    placeholder="For example: Can you work weekends?"
                  />
                </Field>
                <Field label="Kind of answer" id={`${id}-type`}>
                  <Select
                    value={question.field_type}
                    onChange={(e) => {
                      const fieldType = e.target.value as CareerFieldType;
                      update(index, {
                        field_type: fieldType,
                        // A new kind of answer is a new question: the server gives it a fresh key
                        // from its words, so nothing about the old one (its key) sticks to it.
                        key: "",
                        options: fieldType === "select" ? (question.options ?? []) : undefined,
                      });
                    }}
                  >
                    {FIELD_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {FIELD_TYPE_WORDS[type]}
                      </option>
                    ))}
                  </Select>
                </Field>
                {question.field_type === "select" && (
                  <Field label="Choices" help="One choice on each line." id={`${id}-options`}>
                    <TextArea
                      rows={3}
                      value={(question.options ?? []).join("\n")}
                      onChange={(e) =>
                        update(index, {
                          options: e.target.value.split("\n").map((line) => line.trimStart()),
                        })
                      }
                      onBlur={(e) =>
                        update(index, {
                          options: e.target.value
                            .split("\n")
                            .map((line) => line.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </Field>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-neutral-900">
                    <input
                      type="checkbox"
                      checked={question.required}
                      onChange={(e) => update(index, { required: e.target.checked })}
                      className="h-5 w-5 accent-[#e22526]"
                    />
                    <span>Applicants must answer</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <IconButton
                      label={`Move question ${number} up`}
                      icon={<ArrowUp className="h-4 w-4" aria-hidden="true" />}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    />
                    <IconButton
                      label={`Move question ${number} down`}
                      icon={<ArrowDown className="h-4 w-4" aria-hidden="true" />}
                      disabled={index === questions.length - 1}
                      onClick={() => move(index, 1)}
                    />
                    <Button
                      variant="quiet"
                      icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                      aria-label={`Remove question ${number}`}
                      onClick={() => onChange(questions.filter((_, i) => i !== index))}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <Button
        icon={<Plus className="h-4 w-4" aria-hidden="true" />}
        onClick={() => onChange([...questions, blankQuestion()])}
      >
        Add a question
      </Button>
    </fieldset>
  );
}

/**
 * What applicants see for these questions on the website's application form, for checking a
 * form before it goes on a job. Nothing here can be typed into.
 */
export function FormPreview({
  questions,
  emptyText = "This form has no questions yet. Applicants still give their name, email and phone.",
}: {
  questions: CareerFieldDefinition[];
  emptyText?: string;
}) {
  const idBase = useId();
  const shown = filledQuestions(questions);
  return (
    <div
      data-testid="form-preview"
      className="space-y-4 rounded-lg border border-dashed border-neutral-400 bg-neutral-50 p-4"
    >
      <p className="text-sm font-semibold text-neutral-700">
        Preview: what applicants see on the website
      </p>
      {shown.length === 0 ? (
        <p className="text-[15px] text-neutral-700">{emptyText}</p>
      ) : (
        <fieldset disabled className="m-0 min-w-0 space-y-4 border-0 p-0">
          <legend className="sr-only">Preview of the questions</legend>
          {shown.map((question, index) => {
            const id = `${idBase}-${index}`;
            const label = (
              <>
                {question.label}
                {question.required && (
                  <>
                    <span className="text-red-700" aria-hidden="true">
                      {" "}
                      *
                    </span>
                    <span className="sr-only"> (must answer)</span>
                  </>
                )}
              </>
            );
            // The instructions under a question, as the website shows them.
            const help = question.help_text ? (
              <span className="block text-sm font-normal text-neutral-600">
                {question.help_text}
              </span>
            ) : null;
            if (question.field_type === "checkbox") {
              return (
                <label key={index} className="flex min-h-11 items-center gap-3 text-[15px]">
                  <input type="checkbox" className="h-5 w-5" />
                  <span>
                    {label}
                    {help}
                  </span>
                </label>
              );
            }
            if (question.field_type === "yes_no") {
              return (
                <div key={index} className="space-y-1.5" role="group" aria-labelledby={id}>
                  <p id={id} className="text-sm font-semibold text-neutral-800">
                    {label}
                  </p>
                  {help}
                  <div className="flex gap-4">
                    {["Yes", "No"].map((choice) => (
                      <label key={choice} className="flex min-h-11 items-center gap-2 text-[15px]">
                        <input type="radio" name={id} className="h-5 w-5" />
                        {choice}
                      </label>
                    ))}
                  </div>
                </div>
              );
            }
            return (
              <Field key={index} label={label} id={id} help={question.help_text || undefined}>
                {question.field_type === "textarea" ? (
                  <TextArea rows={3} />
                ) : question.field_type === "select" ? (
                  <Select defaultValue="">
                    <option value="">Choose one</option>
                    {(question.options ?? []).map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </Select>
                ) : (
                  <TextInput
                    type={
                      question.field_type === "number"
                        ? "number"
                        : question.field_type === "date_month_year"
                          ? "month"
                          : "text"
                    }
                  />
                )}
              </Field>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}
