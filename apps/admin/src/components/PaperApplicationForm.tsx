import { useEffect, useRef, useState, type FormEvent } from "react";
import { FileText, X } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import type {
  AdminJobApplicationJobRef,
  AdminPaperApplicationForm,
  CareerFieldDefinition,
} from "../types/admin";
import {
  ApiErrorMessage,
  Button,
  Card,
  Field,
  OptionList,
  Select,
  TextArea,
  TextInput,
  useUnsavedChangesWarning,
} from "../ui";

// Slice C5: HR adds a walk-in's paper application to the inbox. They pick the job, type in the
// contact details and as many answers as they like, and/or attach a scan of the filled form (a PDF
// or photo, stored privately like a résumé). They confirm the applicant signed the privacy notice
// on the form, and which notice version was printed on it.

const MAX_SCANS = 3;
const SCAN_ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif";

type Answer = string | boolean;

interface Props {
  api: AdminApiClient;
  /** Jobs on the islands where this person manages applications. */
  jobs: AdminJobApplicationJobRef[];
  onAdded: (reference: string) => void;
  onCancel: () => void;
}

function contentTypeOf(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "heic" || ext === "heif") return `image/${ext}`;
  return "image/jpeg";
}

function AnswerInput({
  field,
  value,
  onChange,
}: {
  field: CareerFieldDefinition;
  value: Answer | undefined;
  onChange: (value: Answer) => void;
}) {
  const id = `paper-answer-${field.key}`;
  const label = `${field.label}${field.required ? " (must be answered unless you attach the scan)" : ""}`;
  const text = typeof value === "string" ? value : "";
  switch (field.field_type) {
    case "yes_no":
      return (
        <Field label={label} help={field.help_text} id={id}>
          <Select value={text} onChange={(e) => onChange(e.target.value)}>
            <option value="">No answer</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </Select>
        </Field>
      );
    case "select":
      return (
        <Field label={label} help={field.help_text} id={id}>
          <Select value={text} onChange={(e) => onChange(e.target.value)}>
            <option value="">No answer</option>
            {(field.options ?? []).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
        </Field>
      );
    case "checkbox":
      return (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-neutral-900">
          <input
            id={id}
            type="checkbox"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
            className="h-5 w-5 accent-[#e22526]"
          />
          <span>
            {label}
            {field.help_text && (
              <span className="block text-sm text-neutral-600">{field.help_text}</span>
            )}
          </span>
        </label>
      );
    case "textarea":
      return (
        <Field label={label} help={field.help_text} id={id}>
          <TextArea
            rows={3}
            value={text}
            maxLength={4000}
            onChange={(e) => onChange(e.target.value)}
          />
        </Field>
      );
    case "date_month_year":
      return (
        <Field label={label} help={field.help_text ?? "Month and year"} id={id}>
          <TextInput type="month" value={text} onChange={(e) => onChange(e.target.value)} />
        </Field>
      );
    case "number":
      return (
        <Field label={label} help={field.help_text} id={id}>
          <TextInput inputMode="decimal" value={text} onChange={(e) => onChange(e.target.value)} />
        </Field>
      );
    default:
      return (
        <Field label={label} help={field.help_text} id={id}>
          <TextInput value={text} maxLength={500} onChange={(e) => onChange(e.target.value)} />
        </Field>
      );
  }
}

export function PaperApplicationForm({ api, jobs, onAdded, onCancel }: Props) {
  const [jobId, setJobId] = useState<number | "">(jobs.length === 1 && jobs[0] ? jobs[0].id : "");
  const [form, setForm] = useState<AdminPaperApplicationForm | null>(null);
  const [formError, setFormError] = useState<unknown>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [scans, setScans] = useState<File[]>([]);
  const [signed, setSigned] = useState(false);
  const [noticeVersion, setNoticeVersion] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty =
    name !== "" ||
    email !== "" ||
    phone !== "" ||
    address !== "" ||
    scans.length > 0 ||
    Object.keys(answers).length > 0;
  // Still registered while the scan uploads and the application saves: leaving then would drop
  // the draft without showing whether it saved. Once it saves, the form closes and lets go.
  useUnsavedChangesWarning(dirty);

  useEffect(() => {
    // A new job: the old job's questions and answers go at once, so nothing can be sent under it.
    setForm(null);
    setAnswers({});
    setFormError(null);
    if (jobId === "") return;
    let live = true;
    api
      .getPaperApplicationForm(jobId)
      .then((res) => {
        if (!live) return;
        setForm(res);
        setNoticeVersion(res.privacy_notice_version);
      })
      .catch((err: unknown) => {
        if (live) setFormError(err);
      });
    return () => {
      live = false;
    };
  }, [api, jobId]);

  function addScans(list: FileList | null) {
    if (!list) return;
    // Copied now: clearing the input below empties the browser's live FileList.
    const picked = Array.from(list);
    setScans((prev) => [...prev, ...picked].slice(0, MAX_SCANS));
    if (fileInput.current) fileInput.current.value = "";
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form || form.job.id !== jobId) return;
    setSaving(true);
    setSaveError(null);
    try {
      const tokens: string[] = [];
      for (const file of scans) {
        const started = await api.startPaperScanUpload(form.job.id, {
          filename: file.name,
          contentType: contentTypeOf(file),
          byteSize: file.size,
        });
        await api.sendFileToStorage(started.upload, file, () => {});
        tokens.push(started.upload_token);
      }
      const res = await api.createPaperApplication({
        job_posting_id: form.job.id,
        applicant_full_name: name.trim(),
        applicant_email: email.trim(),
        applicant_phone: phone.trim(),
        applicant_address: address.trim() || null,
        answers,
        notice_signed: signed,
        privacy_notice_version: noticeVersion.trim(),
        scan_upload_tokens: tokens,
      });
      onAdded(res.job_application.public_reference);
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-5" data-testid="paper-application-form">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-neutral-950">Add a paper application</h2>
          <p className="text-sm text-neutral-600">
            For someone who filled in a printed form. Type in their answers, attach a scan of the
            form, or both.
          </p>
        </div>
      </div>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <fieldset disabled={saving} className="m-0 min-w-0 space-y-4 border-0 p-0">
          <legend className="sr-only">Paper application</legend>
          <Field label="Job they applied for" id="paper-job">
            <Select
              value={jobId === "" ? "" : String(jobId)}
              onChange={(e) => setJobId(e.target.value ? Number.parseInt(e.target.value, 10) : "")}
            >
              <option value="">Choose a job</option>
              <OptionList
                items={jobs}
                getId={(job) => job.id}
                getText={(job) => `${job.title} (${job.branch_name})`}
              />
            </Select>
          </Field>
          <ApiErrorMessage
            error={formError}
            fallback="We couldn't load that job's questions. Try again."
          />

          {form && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Full name" id="paper-name">
                  <TextInput
                    value={name}
                    maxLength={160}
                    required
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
                <Field label="Phone" id="paper-phone">
                  <TextInput
                    type="tel"
                    value={phone}
                    maxLength={40}
                    required
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </Field>
                <Field label="Email" id="paper-email">
                  <TextInput
                    type="email"
                    value={email}
                    maxLength={200}
                    required
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
                <Field label="Mailing address (optional)" id="paper-address">
                  <TextInput
                    value={address}
                    maxLength={300}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </Field>
              </div>

              {form.fields.length > 0 && (
                <section className="space-y-4" aria-label="Their answers">
                  <h3 className="text-base font-semibold text-neutral-950">Their answers</h3>
                  {form.fields.map((field) => (
                    <AnswerInput
                      key={field.key}
                      field={field}
                      value={answers[field.key]}
                      onChange={(value) => setAnswers((prev) => ({ ...prev, [field.key]: value }))}
                    />
                  ))}
                </section>
              )}

              <section className="space-y-2" aria-label="Scan of the form">
                <h3 className="text-base font-semibold text-neutral-950">Scan of the form</h3>
                <p className="text-sm text-neutral-600">
                  A PDF or a photo of each page, up to {MAX_SCANS}. It's kept private, like a
                  résumé.
                </p>
                {scans.length > 0 && (
                  <ul className="divide-y divide-hairline rounded-lg border border-hairline">
                    {scans.map((file, index) => (
                      <li key={`${file.name}-${index}`} className="flex items-center gap-3 p-2">
                        <FileText
                          className="h-5 w-5 shrink-0 text-neutral-600"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate text-[15px]">{file.name}</span>
                        <Button
                          variant="quiet"
                          aria-label={`Remove ${file.name}`}
                          icon={<X className="h-4 w-4" aria-hidden="true" />}
                          onClick={() => setScans((prev) => prev.filter((_, i) => i !== index))}
                        >
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {scans.length < MAX_SCANS && (
                  <label className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-hairline bg-white px-4 text-[15px] font-semibold text-neutral-900 focus-within:ring-2 focus-within:ring-[#e22526] focus-within:ring-offset-2">
                    Attach a scan
                    <input
                      ref={fileInput}
                      data-testid="paper-scan-input"
                      type="file"
                      accept={SCAN_ACCEPT}
                      multiple
                      className="sr-only"
                      onChange={(e) => addScans(e.target.files)}
                    />
                  </label>
                )}
              </section>

              <div className="space-y-3 rounded-lg border border-hairline bg-neutral-50 p-4">
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-neutral-900">
                  <input
                    type="checkbox"
                    data-testid="paper-notice-signed"
                    checked={signed}
                    onChange={(e) => setSigned(e.target.checked)}
                    className="h-5 w-5 accent-[#e22526]"
                  />
                  <span>The applicant signed the paper form's privacy notice</span>
                </label>
                <Field
                  label="Notice version on the printed form"
                  help="It's printed under the privacy notice. Change it only if the form is an older printout."
                  id="paper-notice-version"
                >
                  <TextInput
                    value={noticeVersion}
                    maxLength={64}
                    onChange={(e) => setNoticeVersion(e.target.value)}
                  />
                </Field>
              </div>
            </>
          )}

          <ApiErrorMessage error={saveError} fallback="That didn't save. Try again." />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button onClick={onCancel} fullWidthOnMobile>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={saving}
              loadingLabel={scans.length > 0 ? "Uploading the scan…" : "Adding…"}
              disabled={!form || form.job.id !== jobId || !signed}
              data-testid="paper-application-submit"
              fullWidthOnMobile
            >
              Add application
            </Button>
          </div>
        </fieldset>
      </form>
    </Card>
  );
}
