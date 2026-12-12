import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Briefcase, Copy, Pencil, Plus, Printer, Trash2, Users, XCircle } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canForBranch } from "../lib/permissions";
import { recordPages } from "../lib/siteLinks";
import {
  EMPLOYMENT_WORDS,
  GUAM_TIMEZONE,
  JOB_STATUS_CHOICES,
  JOB_STATUS_WORDS,
  applicantWords,
  filledQuestions,
  closingDateInput,
  closingDateToIso,
  formatDay,
  isPast,
  plural,
  questionChoiceProblem,
  questionProblems,
  withUids,
  type QuestionDraft,
} from "../lib/careerWords";
import type {
  AdminJobPosting,
  AdminJobPostingInput,
  AdminJobTemplateRef,
  AdminMeResponse,
  BranchRef,
  JobEmploymentType,
  JobPostingStatus,
} from "../types/admin";
import {
  ApiErrorMessage,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  InlineStatus,
  OptionList,
  optionLabel,
  Select,
  TextArea,
  TextInput,
  Toast,
  buttonClasses,
  useUnsavedChangesWarning,
} from "../ui";
import { OpenOnSite } from "./OpenOnSite";
import { FlaggedQuestionsNotice, QuestionsEditor } from "./CareerQuestions";

// The Jobs tab (slice C1-HR): every job with how many people applied, its duties, requirements,
// pay and last day to apply; Make a copy; and Close (not Delete) for a job people applied to.

interface Draft {
  title: string;
  branchId: string;
  templateId: string;
  department: string;
  employmentType: JobEmploymentType;
  location: string;
  summary: string;
  responsibilities: string;
  qualifications: string;
  pay: string;
  closesOn: string;
  status: JobPostingStatus;
  questions: QuestionDraft[];
}

function draftFrom(job: AdminJobPosting | null, branchId: string, timeZone: string): Draft {
  return {
    title: job?.title ?? "",
    branchId: job ? String(job.branch_id) : branchId,
    templateId: job?.application_form_template_id ? String(job.application_form_template_id) : "",
    department: job?.department ?? "",
    employmentType: job?.employment_type ?? "full_time",
    location: job?.location_label ?? "",
    summary: job?.summary ?? "",
    responsibilities: job?.responsibilities ?? "",
    qualifications: job?.qualifications ?? "",
    pay: job?.compensation_note ?? "",
    closesOn: closingDateInput(job?.closes_at ?? null, timeZone),
    status: job?.status ?? "draft",
    questions: withUids(job?.custom_fields_json ?? []),
  };
}

function payloadFrom(
  draft: Draft,
  initial: Draft,
  timeZone: string,
  creating: boolean,
): AdminJobPostingInput {
  // The date field shows only the day, so a stored deadline at another time (noon, say) is sent
  // only when staff change the day: saving the pay never moves it to 11:59:59 pm.
  const closing =
    draft.closesOn === initial.closesOn
      ? {}
      : { closes_at: draft.closesOn ? closingDateToIso(draft.closesOn, timeZone) : null };
  // The status goes only when staff changed it, so this save can't reopen a job someone closed
  // while it was on its way.
  const status = creating || draft.status !== initial.status ? { status: draft.status } : {};
  return {
    ...closing,
    ...status,
    title: draft.title.trim(),
    application_form_template_id: draft.templateId ? Number(draft.templateId) : null,
    department: draft.department.trim() || null,
    employment_type: draft.employmentType,
    location_label: draft.location.trim() || null,
    summary: draft.summary.trim(),
    responsibilities: draft.responsibilities.trim() || null,
    qualifications: draft.qualifications.trim() || null,
    compensation_note: draft.pay.trim() || null,
    custom_fields_json: filledQuestions(draft.questions),
  };
}

function timeZoneOf(branches: BranchRef[], branchId: string | number): string {
  return branches.find((b) => String(b.id) === String(branchId))?.timezone || GUAM_TIMEZONE;
}

interface JobEditorProps {
  api: AdminApiClient;
  job: AdminJobPosting | null;
  branches: BranchRef[];
  templates: AdminJobTemplateRef[];
  defaultBranchId: string;
  onSaved: (job: AdminJobPosting, created: boolean) => void;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
  /** While a save is on its way, the list doesn't open or close editors. */
  onSavingChange: (saving: boolean) => void;
}

function JobEditor({
  api,
  job,
  branches,
  templates,
  defaultBranchId,
  onSaved,
  onCancel,
  onDirtyChange,
  onSavingChange,
}: JobEditorProps) {
  const [initial] = useState(() =>
    draftFrom(job, defaultBranchId, timeZoneOf(branches, job?.branch_id ?? defaultBranchId)),
  );
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problems, setProblems] = useState<
    Partial<Record<"title" | "summary" | "questions" | "closes", string>>
  >({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useUnsavedChangesWarning(dirty);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => onSavingChange(saving), [saving, onSavingChange]);
  useEffect(() => () => onSavingChange(false), [onSavingChange]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));
  const timeZone = timeZoneOf(branches, draft.branchId);
  const idBase = job ? `job-${job.id}` : "new-job";
  const islandTemplates = templates.filter(
    (t) => t.branch_id === null || String(t.branch_id) === draft.branchId,
  );
  // A form that's been turned off isn't offered for new jobs, but a job already using it keeps it
  // (and says so) until someone picks another.
  const retiredTemplate =
    job?.application_form_template_id &&
    !islandTemplates.some((t) => t.id === job.application_form_template_id)
      ? {
          id: job.application_form_template_id,
          name: `${optionLabel(job.application_form_template_name ?? "Its old form", 56)} (no longer offered)`,
        }
      : null;
  const islandName =
    branches.find((b) => String(b.id) === draft.branchId)?.name ?? job?.branch_name ?? "the island";

  async function save(event: FormEvent) {
    event.preventDefault();
    const found: typeof problems = {};
    if (!draft.title.trim()) found.title = "Give the job a title.";
    if (!draft.summary.trim()) found.summary = "Say in a sentence or two what the job is.";
    const choiceProblem = questionChoiceProblem(draft.questions);
    if (choiceProblem) found.questions = choiceProblem;
    // A date the field accepts but no deadline can be made from (a five-digit year) is refused
    // here, instead of quietly clearing the deadline.
    if (draft.closesOn && !closingDateToIso(draft.closesOn, timeZone)) {
      found.closes = "Pick a real date, like 2027-01-31.";
    }
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    setError(null);
    try {
      const payload = payloadFrom(draft, initial, timeZone, !job);
      const res = job
        ? await api.updateJobPosting(job.id, payload)
        : await api.createJobPosting({ ...payload, branch_id: Number(draft.branchId) });
      onDirtyChange(false);
      onSaved(res.job_posting, !job);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const refused = questionProblems(error);
  return (
    <form
      onSubmit={(e) => void save(e)}
      noValidate
      data-testid={job ? `job-editor-${job.id}` : "job-editor-new"}
      className="border-t border-hairline bg-neutral-50 p-4 sm:p-6"
    >
      {/* Nothing can be changed while a save is on its way, so the save can't drop an edit. */}
      <fieldset disabled={saving} className="m-0 min-w-0 space-y-5 border-0 p-0">
        <h2 className="text-lg font-semibold text-neutral-950">
          {job ? `Change "${job.title}"` : "Add a job"}
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="Job title" id={`${idBase}-title`} error={problems.title}>
            <TextInput
              value={draft.title}
              maxLength={160}
              onChange={(e) => set("title", e.target.value)}
            />
          </Field>
          {job ? (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-neutral-800">Island</p>
              <p className="flex min-h-11 items-center text-[15px] text-neutral-800">
                {job.branch_name}
              </p>
            </div>
          ) : (
            <Field label="Island" id={`${idBase}-branch`}>
              <Select
                value={draft.branchId}
                onChange={(e) => {
                  const branchId = e.target.value;
                  setDraft((prev) => ({
                    ...prev,
                    branchId,
                    // A form for another island can't go on this job.
                    templateId: templates.some(
                      (t) =>
                        String(t.id) === prev.templateId &&
                        (t.branch_id === null || String(t.branch_id) === branchId),
                    )
                      ? prev.templateId
                      : "",
                  }));
                }}
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Status" id={`${idBase}-status`}>
            <Select
              value={draft.status}
              onChange={(e) => set("status", e.target.value as JobPostingStatus)}
            >
              {JOB_STATUS_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Kind of job" id={`${idBase}-type`}>
            <Select
              value={draft.employmentType}
              onChange={(e) => set("employmentType", e.target.value as JobEmploymentType)}
            >
              {(Object.keys(EMPLOYMENT_WORDS) as JobEmploymentType[]).map((type) => (
                <option key={type} value={type}>
                  {EMPLOYMENT_WORDS[type]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Department (optional)" id={`${idBase}-dept`}>
            <TextInput
              value={draft.department}
              maxLength={120}
              onChange={(e) => set("department", e.target.value)}
              placeholder="For example: Warehouse"
            />
          </Field>
          <Field label="Where the job is (optional)" id={`${idBase}-location`}>
            <TextInput
              value={draft.location}
              maxLength={160}
              onChange={(e) => set("location", e.target.value)}
              placeholder="For example: Harmon, Guam"
            />
          </Field>
        </div>

        <Field
          label="About the job"
          help="A sentence or two. It shows first on the job page and in the list of jobs."
          id={`${idBase}-summary`}
          error={problems.summary}
        >
          <TextArea
            rows={3}
            value={draft.summary}
            onChange={(e) => set("summary", e.target.value)}
          />
        </Field>
        <Field
          label="What the job involves (optional)"
          help="The duties. Put each one on its own line."
          id={`${idBase}-duties`}
        >
          <TextArea
            rows={4}
            value={draft.responsibilities}
            onChange={(e) => set("responsibilities", e.target.value)}
          />
        </Field>
        <Field
          label="What we're looking for (optional)"
          help="Skills, licenses or experience. Put each one on its own line."
          id={`${idBase}-requirements`}
        >
          <TextArea
            rows={4}
            value={draft.qualifications}
            onChange={(e) => set("qualifications", e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field
            label="Pay (optional)"
            help="For example: $15 to $18 an hour. Leave it empty to not show pay."
            id={`${idBase}-pay`}
          >
            <TextInput
              value={draft.pay}
              maxLength={160}
              onChange={(e) => set("pay", e.target.value)}
            />
          </Field>
          <Field
            label="Last day to apply (optional)"
            help={`The job comes off the website when this day ends, ${islandName} time. Leave it empty to keep it up until you close it.`}
            id={`${idBase}-closes`}
            error={problems.closes}
          >
            <div className="flex flex-wrap items-center gap-2">
              <TextInput
                type="date"
                className="max-w-56"
                value={draft.closesOn}
                onChange={(e) => set("closesOn", e.target.value)}
              />
              {draft.closesOn && (
                <Button variant="quiet" onClick={() => set("closesOn", "")}>
                  Clear the date
                </Button>
              )}
            </div>
          </Field>
        </div>
        <Field
          label="Application form"
          help="The questions applicants answer. Make forms in the Application forms tab."
          id={`${idBase}-template`}
        >
          <Select value={draft.templateId} onChange={(e) => set("templateId", e.target.value)}>
            <option value="">No form (only the questions below)</option>
            {retiredTemplate && <option value={retiredTemplate.id}>{retiredTemplate.name}</option>}
            <OptionList items={islandTemplates} getId={(t) => t.id} getText={(t) => t.name} />
          </Select>
        </Field>

        <FlaggedQuestionsNotice
          flagged={job?.flagged_questions}
          what="This job"
          testId="job-editor-flagged"
        />
        <QuestionsEditor
          title="Extra questions for this job (optional)"
          questions={draft.questions}
          onChange={(questions) => set("questions", questions)}
        />

        {problems.questions ? (
          <InlineStatus tone="error">{problems.questions}</InlineStatus>
        ) : refused ? (
          <InlineStatus tone="error">{refused}</InlineStatus>
        ) : (
          <ApiErrorMessage error={error} fallback="The job didn't save. Try again." />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onCancel} disabled={saving} fullWidthOnMobile>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            loadingLabel="Saving…"
            fullWidthOnMobile
          >
            {job ? "Save changes" : "Add the job"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export interface CareersJobsProps {
  api: AdminApiClient;
  me: AdminMeResponse;
  /** Opens the Applications tab on one job; left out for staff who can't see applications. */
  onShowApplications?: (jobId: number) => void;
}

type Editing = number | "new" | null;
type Confirm = { kind: "delete" | "close"; job: AdminJobPosting; dropsDraft: boolean } | null;

export function CareersJobs({ api, me, onShowApplications }: CareersJobsProps) {
  const [jobs, setJobs] = useState<AdminJobPosting[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [templates, setTemplates] = useState<AdminJobTemplateRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [pendingEdit, setPendingEdit] = useState<Editing | undefined>(undefined);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [rowError, setRowError] = useState<{ id: number; error: unknown } | null>(null);
  const [toast, setToast] = useState<{ message: string; nonce: number } | null>(null);
  const [copyingId, setCopyingId] = useState<number | null>(null);
  const [printingId, setPrintingId] = useState<number | null>(null);
  const dirty = useRef(false);
  const onDirtyChange = useCallback((next: boolean) => {
    dirty.current = next;
  }, []);
  const saving = useRef(false);
  // The editor whose save is on its way: its row can't be closed or deleted meanwhile.
  const [savingEditor, setSavingEditor] = useState<Editing>(null);
  const editingRef = useRef<Editing>(null);
  editingRef.current = editing;
  const onSavingChange = useCallback((next: boolean) => {
    saving.current = next;
    setSavingEditor(next ? editingRef.current : null);
  }, []);
  // Each list load takes a ticket; a save or change made meanwhile takes a new one, so a list read
  // before it can't land after it (and show the old pay again).
  const listTicket = useRef(0);
  const settleList = () => {
    listTicket.current += 1;
    setLoading(false);
  };

  const canManage = (branchId: number) => canForBranch(me, "careers.jobs", "manage", branchId);
  const writableBranches = branches.filter((b) => canManage(b.id));

  const load = useCallback(async () => {
    const ticket = ++listTicket.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listJobPostings();
      if (ticket !== listTicket.current) return;
      setJobs(res.job_postings);
      setBranches(res.branches);
      setTemplates(res.templates);
    } catch (err) {
      if (ticket === listTicket.current) setLoadError(err);
    } finally {
      if (ticket === listTicket.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const say = (message: string) => setToast({ message, nonce: Date.now() });

  /**
   * Opening another editor while one has unsaved changes asks first; while one is saving, editors
   * don't open or close at all.
   */
  function requestEdit(next: Editing) {
    if (next === editing || saving.current) return;
    if (dirty.current) setPendingEdit(next);
    else setEditing(next);
  }

  /** A save closes the editor that started it, never whichever is open by then. */
  function saved(job: AdminJobPosting, created: boolean) {
    const from: Editing = created ? "new" : job.id;
    settleList();
    setJobs((prev) => (created ? [job, ...prev] : prev.map((j) => (j.id === job.id ? job : j))));
    setEditing((current) => (current === from ? null : current));
    const onSite = job.publicly_visible ?? job.status === "open";
    say(
      created
        ? onSite
          ? `Added "${job.title}". It's on the website now.`
          : job.status === "draft"
            ? `Added "${job.title}" as a draft. Open it when it's ready.`
            : `Added "${job.title}". It isn't on the website.`
        : `Saved "${job.title}".`,
    );
  }

  async function makeCopy(job: AdminJobPosting) {
    // A second press while the first copy is being made makes nothing more.
    if (copyingId !== null) return;
    setCopyingId(job.id);
    setRowError(null);
    try {
      const res = await api.duplicateJobPosting(job.id);
      settleList();
      setJobs((prev) => [res.job_posting, ...prev]);
      // The copy opens to change, unless another job has unsaved changes or is saving.
      if (!dirty.current && !saving.current) setEditing(res.job_posting.id);
      say(`Made a copy of "${job.title}". It's a draft: change what you need, then open it.`);
    } catch (err) {
      setRowError({ id: job.id, error: err });
    } finally {
      setCopyingId(null);
    }
  }

  // "Print blank applications" (slice C4): the printable form, saved as a PDF to print.
  async function printBlank(job: AdminJobPosting) {
    if (printingId !== null) return;
    setPrintingId(job.id);
    setRowError(null);
    try {
      const file = await api.downloadJobApplicationPdf(job.id, job.slug);
      if (typeof URL.createObjectURL === "function") {
        const objectUrl = URL.createObjectURL(file.blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = file.filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => {
          if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(objectUrl);
        }, 1000);
      }
      say(`Downloaded the blank application for "${job.title}". Open it to print.`);
    } catch (err) {
      setRowError({ id: job.id, error: err });
    } finally {
      setPrintingId(null);
    }
  }

  async function runConfirm() {
    if (!confirm) return;
    const { kind, job } = confirm;
    // Its save started after the dialog opened: wait for it, rather than close or delete the job
    // under it.
    if (saving.current && savingEditor === job.id) return;
    setBusy(true);
    setActionError(null);
    try {
      if (kind === "close") {
        const res = await api.updateJobPosting(job.id, { status: "closed" });
        settleList();
        setJobs((prev) => prev.map((j) => (j.id === job.id ? res.job_posting : j)));
        say(`Closed "${job.title}". It's off the website, and the applications are kept.`);
      } else {
        await api.deleteJobPosting(job.id);
        settleList();
        setJobs((prev) => prev.filter((j) => j.id !== job.id));
        say(`Deleted "${job.title}".`);
      }
      if (editing === job.id) setEditing(null);
      setConfirm(null);
    } catch (err) {
      setActionError(err);
      // Someone applied since the list loaded: show the real count (and Close instead of Delete).
      if (err instanceof AdminApiError && err.code === "job_has_applications") void load();
    } finally {
      setBusy(false);
    }
  }

  const editorFor = (job: AdminJobPosting | null) => (
    <JobEditor
      key={job ? job.id : "new"}
      api={api}
      job={job}
      branches={job ? branches : writableBranches}
      templates={templates}
      defaultBranchId={writableBranches[0] ? String(writableBranches[0].id) : ""}
      onSaved={saved}
      onCancel={() => setEditing(null)}
      onDirtyChange={onDirtyChange}
      onSavingChange={onSavingChange}
    />
  );

  return (
    <div className="space-y-5" data-testid="careers-jobs">
      <Toast
        message={toast?.message ?? null}
        nonce={toast?.nonce}
        onDismiss={() => setToast(null)}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] text-neutral-700">
          Drafts stay off the website until you open them.
        </p>
        {writableBranches.length > 0 && editing !== "new" && (
          <Button
            variant="primary"
            icon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => requestEdit("new")}
            fullWidthOnMobile
          >
            Add a job
          </Button>
        )}
      </div>

      {editing === "new" && <Card className="overflow-hidden p-0">{editorFor(null)}</Card>}

      {loadError !== null && (
        <ApiErrorMessage
          error={loadError}
          fallback="We couldn't load the jobs. Try again."
          action={<Button onClick={() => void load()}>Try again</Button>}
        />
      )}

      <div
        className="overflow-hidden rounded-xl border border-hairline bg-white"
        aria-busy={loading || undefined}
      >
        {loading && jobs.length === 0 ? (
          <p className="p-8 text-center text-[15px] text-neutral-600">Loading jobs…</p>
        ) : jobs.length === 0 ? (
          <EmptyState icon={<Briefcase aria-hidden="true" />}>
            No jobs yet. Add one and it shows on the Careers page once you open it.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-hairline">
            {jobs.map((job) => {
              const manage = canManage(job.branch_id);
              const total = job.applications_count ?? 0;
              const fresh = job.new_applications_count ?? 0;
              const timeZone = timeZoneOf(branches, job.branch_id);
              const closesPast = isPast(job.closes_at);
              const closingDay = formatDay(job.closes_at, timeZone);
              // The count links to the applications only for staff who can see this island's.
              const canSeeApplications =
                onShowApplications &&
                canForBranch(me, "careers.applications", "view", job.branch_id);
              return (
                <li key={job.id} data-testid={`admin-job-row-${job.slug}`}>
                  <div className="flex flex-col gap-3 p-4 sm:px-6 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          tone={
                            job.status === "open"
                              ? "success"
                              : job.status === "draft"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {JOB_STATUS_WORDS[job.status]}
                        </Badge>
                        {job.status === "open" && closesPast && (
                          <Badge tone="neutral">Past its last day</Badge>
                        )}
                        {(job.flagged_questions?.length ?? 0) > 0 && (
                          <Badge tone="warning">Question to fix</Badge>
                        )}
                      </div>
                      <p className="text-[15px] font-semibold break-words text-neutral-950">
                        {job.title}
                      </p>
                      <p className="text-sm text-neutral-600">
                        {[job.branch_name, job.department, EMPLOYMENT_WORDS[job.employment_type]]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <FlaggedQuestionsNotice
                        flagged={job.flagged_questions}
                        what="This job"
                        testId={`job-flagged-${job.id}`}
                      />
                      <p className="text-sm text-neutral-600">
                        {closingDay ? `Last day to apply: ${closingDay}` : "No last day to apply"}
                        {job.compensation_note ? ` · Pay: ${job.compensation_note}` : ""}
                      </p>
                      {canSeeApplications && total > 0 ? (
                        <Button
                          variant="quiet"
                          data-testid={`job-applicants-${job.id}`}
                          onClick={() => onShowApplications(job.id)}
                          icon={<Users className="h-4 w-4" aria-hidden="true" />}
                          className="-ml-4 underline underline-offset-2"
                        >
                          {applicantWords(total, fresh)}
                          <span className="sr-only">: see the applications for {job.title}</span>
                        </Button>
                      ) : (
                        <p
                          data-testid={`job-applicants-${job.id}`}
                          className="text-[15px] font-semibold text-neutral-800"
                        >
                          {applicantWords(total, fresh)}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <OpenOnSite page={recordPages.job(job)} name={job.title} />
                      {job.printable_pdf_url ? (
                        // The job has its own PDF (set in the job's details): print that one.
                        <a
                          href={job.printable_pdf_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={`job-print-${job.id}`}
                          aria-label={`Print blank applications for ${job.title} (opens the job's own PDF)`}
                          className={buttonClasses({})}
                        >
                          <Printer className="h-4 w-4" aria-hidden="true" />
                          Print blank applications
                        </a>
                      ) : (
                        <Button
                          data-testid={`job-print-${job.id}`}
                          icon={<Printer className="h-4 w-4" aria-hidden="true" />}
                          aria-label={`Print blank applications for ${job.title}`}
                          loading={printingId === job.id}
                          loadingLabel="Getting the form…"
                          disabled={printingId !== null}
                          onClick={() => void printBlank(job)}
                        >
                          Print blank applications
                        </Button>
                      )}
                      {manage ? (
                        <>
                          <Button
                            icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                            aria-expanded={editing === job.id}
                            aria-label={`${editing === job.id ? "Close" : "Change"} ${job.title}`}
                            onClick={() => requestEdit(editing === job.id ? null : job.id)}
                          >
                            {editing === job.id ? "Close" : "Change"}
                          </Button>
                          <Button
                            icon={<Copy className="h-4 w-4" aria-hidden="true" />}
                            aria-label={`Make a copy of ${job.title}`}
                            loading={copyingId === job.id}
                            loadingLabel="Making a copy…"
                            disabled={copyingId !== null}
                            onClick={() => void makeCopy(job)}
                          >
                            Make a copy
                          </Button>
                          {total > 0 ? (
                            job.status !== "closed" && (
                              <Button
                                icon={<XCircle className="h-4 w-4" aria-hidden="true" />}
                                aria-label={`Close the job ${job.title}`}
                                disabled={savingEditor === job.id}
                                onClick={() => {
                                  setActionError(null);
                                  setConfirm({
                                    kind: "close",
                                    job,
                                    dropsDraft: editing === job.id && dirty.current,
                                  });
                                }}
                              >
                                Close job
                              </Button>
                            )
                          ) : (
                            <Button
                              variant="quiet"
                              icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                              aria-label={`Delete ${job.title}`}
                              disabled={savingEditor === job.id}
                              onClick={() => {
                                setActionError(null);
                                setConfirm({
                                  kind: "delete",
                                  job,
                                  dropsDraft: editing === job.id && dirty.current,
                                });
                              }}
                            >
                              Delete
                            </Button>
                          )}
                        </>
                      ) : (
                        <span
                          data-testid={`posting-view-only-${job.id}`}
                          className="text-sm text-neutral-600"
                        >
                          You can look but not change this job
                        </span>
                      )}
                    </div>
                  </div>
                  {rowError?.id === job.id && (
                    <ApiErrorMessage
                      error={rowError.error}
                      fallback="That didn't work. Try again."
                      className="mx-4 mb-4 sm:mx-6"
                    />
                  )}
                  {editing === job.id && editorFor(job)}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.kind === "close"
            ? `Close "${confirm.job.title}"?`
            : `Delete "${confirm?.job.title ?? ""}"?`
        }
        message={
          confirm?.kind === "close"
            ? `It comes off the website and nobody new can apply. ${plural(
                confirm.job.applications_count ?? 0,
                "application is",
                "applications are",
              )} kept. You can open it again later.${confirm.dropsDraft ? " Your unsaved changes to it are dropped." : ""}`
            : `It comes off the website and can't be brought back. Nobody has applied to it.${confirm?.dropsDraft ? " Your unsaved changes to it are dropped." : ""}`
        }
        confirmLabel={confirm?.kind === "close" ? "Close the job" : "Delete the job"}
        tone={confirm?.kind === "close" ? "primary" : "danger"}
        // The job's own save is on its way: wait for it before closing or deleting.
        busy={busy || (confirm !== null && savingEditor === confirm.job.id)}
        busyLabel={
          !busy && confirm !== null && savingEditor === confirm.job.id
            ? "Saving your changes first…"
            : confirm?.kind === "close"
              ? "Closing…"
              : "Deleting…"
        }
        status={<ApiErrorMessage error={actionError} fallback="That didn't work. Try again." />}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void runConfirm()}
      />
      <ConfirmDialog
        open={pendingEdit !== undefined}
        title="Leave without saving?"
        message="The job you're changing has changes that aren't saved. They'll be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep changing it"
        onCancel={() => setPendingEdit(undefined)}
        onConfirm={() => {
          dirty.current = false;
          setEditing(pendingEdit ?? null);
          setPendingEdit(undefined);
        }}
      />
    </div>
  );
}
