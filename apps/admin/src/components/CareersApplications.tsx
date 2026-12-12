import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileText,
  Inbox,
  Mail,
  Paperclip,
  Phone,
  Plus,
  Search,
} from "lucide-react";
import { mailtoHref, telHref } from "@ambros/contact-links";
import type { AdminApiClient } from "../lib/api";
import { canForBranch } from "../lib/permissions";
import { PaperApplicationForm } from "./PaperApplicationForm";
import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_WORDS,
  DECISIONS,
  DECISION_WORDS,
  documentSize,
  documentTypeWord,
  formatDay,
} from "../lib/careerWords";
import { URL_REPLACED_EVENT } from "../lib/inquiryWords";
import type {
  AdminJobApplication,
  AdminJobApplicationDocument,
  AdminJobApplicationJobRef,
  AdminJobApplicationsMeta,
  AdminJobApplicationUpdateInput,
  AdminMeResponse,
  JobApplicationClosedReason,
  JobApplicationSource,
  JobApplicationStatus,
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
  Select,
  TextArea,
  TextInput,
  Toast,
  buttonClasses,
  useUnsavedChangesWarning,
} from "../ui";

// The Applications tab (slice C1-HR): who applied and when, newest first; find someone by name or
// reference on the server; filter by where it stands and by job; email or call them; and keep an
// application past its delete date. Outcomes and a notes timeline come with slice C2.

const PER_PAGE = 25;

interface Filters {
  status: JobApplicationStatus | "";
  jobId: number | "";
  source: JobApplicationSource | "";
  query: string;
  page: number;
}

/**
 * The address a screen was opened with: `status` (the Overview tile opens New) and `ref` (an alert
 * email links to one application). Both are read once and taken off the address, so they don't
 * follow staff around; a reference can name a person's application.
 */
function readStartFilters(initialJobId: number | null): { filters: Filters; ref: string } {
  const empty = {
    status: "" as const,
    jobId: initialJobId ?? ("" as const),
    source: "" as const,
    query: "",
    page: 1,
  };
  if (typeof window === "undefined") return { filters: empty, ref: "" };
  const url = new URL(window.location.href);
  const status = url.searchParams.get("status")?.trim().toLowerCase() ?? "";
  const ref = (url.searchParams.get("ref") ?? "").trim().slice(0, 100);
  return {
    filters: {
      ...empty,
      status: (APPLICATION_STATUSES as string[]).includes(status)
        ? (status as JobApplicationStatus)
        : "",
      query: ref,
    },
    ref,
  };
}

interface Draft {
  status: JobApplicationStatus;
  /** How a closed one ended (LC-16); "" leaves it unrecorded. */
  decision: JobApplicationClosedReason | "";
  notes: string;
  hold: boolean;
  holdReason: string;
}

function draftFrom(app: AdminJobApplication): Draft {
  return {
    status: app.status,
    decision: app.closed_reason ?? "",
    notes: app.internal_notes ?? "",
    hold: app.legal_hold,
    holdReason: app.legal_hold_reason ?? "",
  };
}

interface DetailProps {
  api: AdminApiClient;
  app: AdminJobApplication;
  canManage: boolean;
  onSaved: (app: AdminJobApplication) => void;
  /** Tells the list when there are unsaved changes, so another row or filter asks first. */
  onDirtyChange: (dirty: boolean) => void;
  /** While a save is on its way, the list doesn't switch rows or reload. */
  onSavingChange: (saving: boolean) => void;
}

function ApplicationDetail({
  api,
  app,
  canManage,
  onSaved,
  onDirtyChange,
  onSavingChange,
}: DetailProps) {
  const stored = draftFrom(app);
  const [draft, setDraft] = useState<Draft>(stored);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [download, setDownload] = useState<{ ok: string } | { error: unknown } | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored);
  useUnsavedChangesWarning(dirty);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => onSavingChange(saving), [saving, onSavingChange]);
  useEffect(() => () => onSavingChange(false), [onSavingChange]);

  // Saving only extends how long it's kept when the decision itself is new or changed.
  const decisionChanges =
    draft.status === "closed" &&
    (app.status !== "closed" || draft.decision !== (app.closed_reason ?? ""));
  const email = mailtoHref(app.applicant_email);
  const call = telHref(app.applicant_phone);
  const id = app.id;

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const reason = draft.hold ? draft.holdReason.trim() || null : null;
      const storedReason = app.legal_hold ? app.legal_hold_reason?.trim() || null : null;
      const payload: AdminJobApplicationUpdateInput = {
        status: draft.status,
        internal_notes: draft.notes.trim() || null,
      };
      if (draft.status === "closed") payload.closed_reason = draft.decision || null;
      if (draft.hold !== app.legal_hold || reason !== storedReason) {
        payload.legal_hold = draft.hold;
        payload.legal_hold_reason = reason;
      }
      const res = await api.updateJobApplication(id, payload);
      setDraft(draftFrom(res.job_application));
      setSaved(true);
      onSaved(res.job_application);
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  async function downloadFile(doc: AdminJobApplicationDocument) {
    if (downloadingId !== null) return;
    setDownloadingId(doc.id);
    setDownload(null);
    try {
      const res = await api.downloadJobApplicationDocument(id, doc.id, doc.filename);
      const filename = res.filename || doc.filename;
      if (typeof URL.createObjectURL === "function") {
        const objectUrl = URL.createObjectURL(res.blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = filename;
          anchor.rel = "noopener noreferrer";
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
        } finally {
          // Checked again when it runs: the page (or a test) may have changed URL by then.
          setTimeout(() => {
            if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(objectUrl);
          }, 1000);
        }
      }
      setDownload({ ok: `Downloaded "${filename}".` });
    } catch (err) {
      setDownload({ error: err });
    } finally {
      setDownloadingId(null);
    }
  }

  const sectionTitle = "text-base font-semibold text-neutral-950";
  return (
    <div
      id={`application-detail-${id}`}
      data-testid={`application-detail-${id}`}
      className="space-y-5 border-t border-hairline bg-neutral-50 p-4 sm:p-6"
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="min-w-0 space-y-2 rounded-lg border border-hairline bg-white p-4">
          <h2 className={sectionTitle}>How to reach them</h2>
          <p className="text-[15px] font-semibold break-words text-neutral-950">
            {app.applicant_full_name}
          </p>
          <p className="text-[15px] break-all text-neutral-800">{app.applicant_email}</p>
          <p className="text-[15px] text-neutral-800">{app.applicant_phone}</p>
          {app.applicant_address && (
            <p className="text-[15px] break-words text-neutral-700">{app.applicant_address}</p>
          )}
          <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap">
            {email && (
              <a
                href={email}
                data-testid={`application-email-${id}`}
                className={buttonClasses({ variant: "primary", fullWidthOnMobile: true })}
              >
                <Mail className="h-4 w-4" aria-hidden="true" />
                Email them
              </a>
            )}
            {call && (
              <a
                href={call}
                data-testid={`application-call-${id}`}
                className={buttonClasses({ fullWidthOnMobile: true })}
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                Call them
              </a>
            )}
          </div>
          <p className="pt-1 text-sm text-neutral-600" data-testid={`application-consent-${id}`}>
            {app.source === "paper"
              ? `Paper application for ${app.job_title} (${app.branch_name}), added ${formatDay(app.created_at)}${app.entered_by_name ? ` by ${app.entered_by_name}` : ""}. They signed the privacy notice on the form (version ${app.privacy_notice_version}).`
              : `Applied ${formatDay(app.created_at)} for ${app.job_title} (${app.branch_name}). They agreed to the applicant notice (version ${app.privacy_notice_version}).`}
          </p>
        </section>

        <section className="min-w-0 space-y-2 rounded-lg border border-hairline bg-white p-4">
          <h2 className={sectionTitle}>Their answers</h2>
          {app.answers_json.length === 0 ? (
            <p className="text-[15px] text-neutral-700">This job had no questions to answer.</p>
          ) : (
            <dl className="space-y-3">
              {app.answers_json.map((entry) => (
                <div key={entry.key}>
                  <dt className="text-sm font-semibold text-neutral-700">{entry.label}</dt>
                  <dd className="text-[15px] break-words text-neutral-950">
                    {entry.answer === null || entry.answer === ""
                      ? "No answer"
                      : entry.answer === true || entry.answer === "yes"
                        ? "Yes"
                        : entry.answer === false || entry.answer === "no"
                          ? "No"
                          : String(entry.answer)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>

      <section
        data-testid={`application-documents-${id}`}
        className="space-y-2 rounded-lg border border-hairline bg-white p-4"
      >
        <h2 className={sectionTitle}>Résumé and files</h2>
        <p className="text-sm text-neutral-600">Each download is noted in the Activity log.</p>
        {!app.documents || app.documents.length === 0 ? (
          <p className="text-[15px] text-neutral-700">They didn't attach any files.</p>
        ) : (
          <ul className="divide-y divide-hairline">
            {app.documents.map((doc) => (
              <li
                key={doc.id}
                data-testid={`application-document-row-${doc.id}`}
                className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <FileText className="h-5 w-5 shrink-0 text-neutral-600" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold text-neutral-950">
                      {doc.filename}
                    </p>
                    <p className="text-sm text-neutral-600">
                      {documentTypeWord(doc.content_type)} · {documentSize(doc.byte_size)}
                    </p>
                  </div>
                </div>
                <Button
                  data-testid={`download-document-btn-${doc.id}`}
                  icon={<Download className="h-4 w-4" aria-hidden="true" />}
                  loading={downloadingId === doc.id}
                  loadingLabel="Getting the file…"
                  aria-label={`Download ${doc.filename}`}
                  onClick={() => void downloadFile(doc)}
                  fullWidthOnMobile
                >
                  Download
                </Button>
              </li>
            ))}
          </ul>
        )}
        {download && "ok" in download && <InlineStatus tone="success">{download.ok}</InlineStatus>}
        {download && "error" in download && (
          <ApiErrorMessage error={download.error} fallback="The file didn't download. Try again." />
        )}
      </section>

      <form onSubmit={(e) => void save(e)} className="space-y-4">
        <fieldset
          // Nothing can be changed while a save is on its way, so the save can't drop an edit.
          disabled={!canManage || saving}
          data-testid={`app-review-fields-${id}`}
          className="m-0 min-w-0 space-y-4 border-0 p-0"
        >
          <legend className="sr-only">Review</legend>
          {!canManage && (
            <p className="text-sm text-neutral-600">
              You can look at this application but not change it.
            </p>
          )}
          <Field label="Where it stands" id={`app-status-${id}`}>
            <Select
              value={draft.status}
              onChange={(e) =>
                setDraft((d) => ({ ...d, status: e.target.value as JobApplicationStatus }))
              }
            >
              {APPLICATION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {APPLICATION_STATUS_WORDS[status]}
                </option>
              ))}
            </Select>
          </Field>
          {draft.status === "closed" && (
            <Field
              label="How did it end?"
              id={`app-decision-${id}`}
              help={
                decisionChanges
                  ? draft.decision === "hired"
                    ? "Hiring someone is a decision about everyone who applied for this job: we keep all of their applications for 12 months from today."
                    : "Closing it is the hiring decision: we keep the application for 12 months from today."
                  : app.decided_at
                    ? `Decision recorded ${formatDay(app.decided_at)}. Kept until ${formatDay(app.retain_until)} unless something later moves that date out.`
                    : undefined
              }
            >
              <Select
                value={draft.decision}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    decision: e.target.value as JobApplicationClosedReason | "",
                  }))
                }
                data-testid={`app-decision-select-${id}`}
              >
                <option value="">Not recorded</option>
                {DECISIONS.map((decision) => (
                  <option key={decision} value={decision}>
                    {DECISION_WORDS[decision]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="space-y-2 rounded-lg border border-hairline bg-white p-4">
            <p className="text-sm text-neutral-700" data-testid={`app-retention-${id}`}>
              {app.legal_hold
                ? "This application is being kept and won't be deleted automatically."
                : `We keep applications for 12 months after the later of the date they apply and our decision, then delete them. This one goes on ${formatDay(app.retain_until)}.`}
              {app.decided_at ? ` Decision recorded ${formatDay(app.decided_at)}.` : ""}
            </p>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-neutral-900">
              <input
                type="checkbox"
                checked={draft.hold}
                onChange={(e) => setDraft((d) => ({ ...d, hold: e.target.checked }))}
                className="h-5 w-5 accent-[#e22526]"
              />
              <span>Keep this application (a complaint or legal matter needs it)</span>
            </label>
            {draft.hold && (
              <Field label="Why it's being kept" id={`app-hold-reason-${id}`}>
                <TextInput
                  value={draft.holdReason}
                  maxLength={300}
                  onChange={(e) => setDraft((d) => ({ ...d, holdReason: e.target.value }))}
                />
              </Field>
            )}
          </div>
          <Field label="Notes for HR" help="Only HR staff see these." id={`app-notes-${id}`}>
            <TextArea
              rows={3}
              value={draft.notes}
              onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
            />
          </Field>
          <ApiErrorMessage error={saveError} fallback="That didn't save. Try again." />
          {saved && !dirty && <InlineStatus tone="success">Saved.</InlineStatus>}
          {canManage && (
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                loading={saving}
                loadingLabel="Saving…"
                disabled={!dirty}
                fullWidthOnMobile
              >
                Save
              </Button>
            </div>
          )}
        </fieldset>
      </form>
    </div>
  );
}

export interface CareersApplicationsProps {
  api: AdminApiClient;
  me: AdminMeResponse;
  /** Opened from a job's "3 applied" link: start on that job. */
  initialJobId?: number | null;
}

export function CareersApplications({ api, me, initialJobId = null }: CareersApplicationsProps) {
  const [start] = useState(() => readStartFilters(initialJobId));
  const [filters, setFilters] = useState<Filters>(start.filters);
  const [searchDraft, setSearchDraft] = useState(start.filters.query);
  const [applications, setApplications] = useState<AdminJobApplication[]>([]);
  const [jobs, setJobs] = useState<AdminJobApplicationJobRef[]>([]);
  const [meta, setMeta] = useState<AdminJobApplicationsMeta>({
    page: 1,
    per_page: PER_PAGE,
    total_count: 0,
    total_pages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const openRef = useRef(start.ref.toLowerCase());
  // Only the newest request's answer is used: a slow answer for an older search can't replace
  // the list the person is now looking at.
  const requestId = useRef(0);
  // The filters a load already answered (the server moved a page past the end to the last one).
  const skipLoadFor = useRef<string | null>(null);

  // An open application with unsaved changes: opening another one, or changing the search,
  // filters or page (which can take it off the list), asks first.
  const detailDirty = useRef(false);
  const onDetailDirty = useCallback((dirty: boolean) => {
    detailDirty.current = dirty;
  }, []);
  const detailSaving = useRef(false);
  const onDetailSaving = useCallback((saving: boolean) => {
    detailSaving.current = saving;
  }, []);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  // `rowSwitch` actions open or close a row themselves. Every other one (filters, search, page)
  // closes the open row right away, so nothing can be typed into a row the new list may not have.
  // While a save is on its way, nothing switches.
  const guard = (action: () => void, rowSwitch = false) => {
    if (detailSaving.current) return;
    const run = rowSwitch
      ? action
      : () => {
          setExpandedId(null);
          action();
        };
    if (detailDirty.current) setPendingAction(() => run);
    else run();
  };

  const update = (patch: Partial<Filters>) =>
    guard(() => setFilters((prev) => ({ ...prev, page: 1, ...patch })));

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("status") && !url.searchParams.has("ref")) return;
    url.searchParams.delete("status");
    url.searchParams.delete("ref");
    window.history.replaceState(window.history.state, "", url);
    // So the shell's "Keep editing" after a Back puts back this address, not the one with the
    // reference in it.
    window.dispatchEvent(new Event(URL_REPLACED_EVENT));
  }, []);

  const load = useCallback(async () => {
    const ticket = ++requestId.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listJobApplications({
        status: filters.status || undefined,
        q: filters.query || undefined,
        jobPostingId: filters.jobId === "" ? undefined : filters.jobId,
        source: filters.source || undefined,
        page: filters.page,
        perPage: PER_PAGE,
      });
      if (ticket !== requestId.current) return;
      setApplications(res.job_applications);
      if (res.jobs) setJobs(res.jobs);
      setMeta(
        res.meta ?? {
          page: filters.page,
          per_page: PER_PAGE,
          total_count: res.job_applications.length,
          total_pages: 1,
        },
      );
      // A page past the end (the last page emptied since) shows the last one.
      // The list is already that page's, so the page change doesn't load it again.
      if (res.meta && res.meta.page !== filters.page) {
        const next = { ...filters, page: res.meta.page };
        skipLoadFor.current = JSON.stringify(next);
        setFilters(next);
      }
      // An alert email's link opens that one application.
      if (openRef.current) {
        const match = res.job_applications.find(
          (app) => app.public_reference.toLowerCase() === openRef.current,
        );
        openRef.current = "";
        if (match) setExpandedId(match.id);
      }
    } catch (err) {
      if (ticket === requestId.current) setLoadError(err);
    } finally {
      if (ticket === requestId.current) setLoading(false);
    }
  }, [api, filters]);

  useEffect(() => {
    if (skipLoadFor.current === JSON.stringify(filters)) {
      skipLoadFor.current = null;
      return;
    }
    void load();
    // `load` changes exactly when `filters` does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    update({ query: searchDraft.trim().slice(0, 100) });
  }

  function clearSearch() {
    guard(() => {
      setSearchDraft("");
      setFilters((prev) => ({ ...prev, page: 1, query: "" }));
    });
  }

  const searching = filters.query.length > 0;
  const filtered =
    searching || filters.status !== "" || filters.jobId !== "" || filters.source !== "";
  // Jobs this person can add a paper application to (they manage applications on its island).
  const paperJobs = jobs.filter((job) =>
    canForBranch(me, "careers.applications", "manage", job.branch_id),
  );
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<{ message: string; nonce: number } | null>(null);

  return (
    <div className="space-y-5" data-testid="hr-applicant-inbox">
      <Toast
        message={added?.message ?? null}
        nonce={added?.nonce}
        onDismiss={() => setAdded(null)}
      />
      {adding ? (
        <PaperApplicationForm
          api={api}
          jobs={paperJobs}
          onCancel={() => setAdding(false)}
          onAdded={(reference) => {
            setAdding(false);
            setAdded({ message: `Added the paper application ${reference}.`, nonce: Date.now() });
            guard(() => setFilters((prev) => ({ ...prev, page: 1, source: "paper", query: "" })));
            setSearchDraft("");
          }}
        />
      ) : (
        paperJobs.length > 0 && (
          <div className="flex justify-end">
            <Button
              variant="primary"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setAdding(true)}
              data-testid="add-paper-application"
              fullWidthOnMobile
            >
              Add a paper application
            </Button>
          </div>
        )
      )}
      <Card className="space-y-5">
        <form onSubmit={submitSearch} role="search" className="space-y-2">
          <Field
            label="Find an applicant"
            id="application-search"
            help="Type part of their name, or a reference (APP-…)."
          >
            <TextInput
              type="search"
              value={searchDraft}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => setSearchDraft(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="primary"
              icon={<Search className="h-4 w-4" aria-hidden="true" />}
              data-testid="application-search-submit"
            >
              Search
            </Button>
            {searching && (
              <Button variant="quiet" onClick={clearSearch} data-testid="application-search-clear">
                Clear search
              </Button>
            )}
          </div>
        </form>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Show" id="application-status-filter">
            <Select
              value={filters.status}
              onChange={(e) => update({ status: e.target.value as JobApplicationStatus | "" })}
            >
              <option value="">Everyone</option>
              {APPLICATION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {APPLICATION_STATUS_WORDS[status]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Job" id="application-job-filter">
            <Select
              value={filters.jobId === "" ? "" : String(filters.jobId)}
              onChange={(e) =>
                update({ jobId: e.target.value ? Number.parseInt(e.target.value, 10) : "" })
              }
            >
              <option value="">All jobs</option>
              <OptionList
                items={jobs}
                getId={(job) => job.id}
                getText={(job) => `${job.title} (${job.branch_name})`}
              />
            </Select>
          </Field>
          <Field label="Came in" id="application-source-filter">
            <Select
              value={filters.source}
              onChange={(e) => update({ source: e.target.value as JobApplicationSource | "" })}
            >
              <option value="">Online and paper</option>
              <option value="online">Online</option>
              <option value="paper">Paper</option>
            </Select>
          </Field>
        </div>
      </Card>

      {loadError !== null && (
        <ApiErrorMessage
          error={loadError}
          fallback="We couldn't load the applications. Try again."
          // Through guard: a retry can replace the list, and with it an open application's notes.
          action={<Button onClick={() => guard(() => void load())}>Try again</Button>}
        />
      )}

      <div
        className="overflow-hidden rounded-xl border border-hairline bg-white"
        aria-busy={loading || undefined}
      >
        {loading && applications.length > 0 && (
          <p
            role="status"
            className="border-b border-hairline px-4 py-2 text-sm text-neutral-600 sm:px-6"
          >
            Updating the list…
          </p>
        )}
        {meta.search?.limited && (
          <InlineStatus tone="info" className="m-4" data-testid="applications-search-limited">
            Names were searched in the newest {meta.search.scan_limit.toLocaleString("en-US")}{" "}
            applications. References (APP-…) were searched in all of them.
          </InlineStatus>
        )}
        {loading && applications.length === 0 ? (
          <p className="p-8 text-center text-[15px] text-neutral-600">Loading applications…</p>
        ) : applications.length === 0 ? (
          <div data-testid="applications-empty-state">
            <EmptyState
              icon={<Inbox aria-hidden="true" />}
              action={
                searching ? <Button onClick={clearSearch}>Clear the search</Button> : undefined
              }
            >
              {searching
                ? `Nobody matches "${filters.query}". Check the spelling, or try part of the name.`
                : filtered
                  ? "No applications match these choices."
                  : "No applications yet. They show up here as soon as people apply."}
            </EmptyState>
          </div>
        ) : (
          <ul className="divide-y divide-hairline">
            {applications.map((app) => {
              const expanded = expandedId === app.id;
              const files = app.documents?.length ?? 0;
              return (
                <li key={app.id} data-testid={`admin-application-row-${app.public_reference}`}>
                  <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          data-testid={`application-applied-${app.id}`}
                          className="text-sm font-semibold text-neutral-800"
                        >
                          Applied {formatDay(app.created_at)}
                        </span>
                        <Badge
                          tone={
                            app.status === "new"
                              ? "danger"
                              : app.status === "closed"
                                ? "neutral"
                                : "warning"
                          }
                        >
                          {APPLICATION_STATUS_WORDS[app.status]}
                        </Badge>
                        {app.source === "paper" && (
                          <span data-testid={`application-paper-${app.id}`}>
                            <Badge tone="neutral">Paper</Badge>
                          </span>
                        )}
                        {app.legal_hold && <Badge tone="warning">Being kept</Badge>}
                        {files > 0 && (
                          <span className="inline-flex items-center gap-1 text-sm text-neutral-700">
                            <Paperclip className="h-4 w-4" aria-hidden="true" />
                            {files === 1 ? "1 file" : `${files} files`}
                          </span>
                        )}
                      </div>
                      <p className="text-[15px] font-semibold break-words text-neutral-950">
                        {app.applicant_full_name}
                      </p>
                      <p className="text-sm break-words text-neutral-600">
                        {app.job_title} · {app.branch_name} ·{" "}
                        <span className="font-mono">{app.public_reference}</span>
                      </p>
                    </div>
                    <Button
                      onClick={() => guard(() => setExpandedId(expanded ? null : app.id), true)}
                      // Rows of a list that is being replaced can't be opened (and typed into).
                      disabled={loading && !expanded}
                      aria-expanded={expanded}
                      aria-controls={expanded ? `application-detail-${app.id}` : undefined}
                      aria-label={`${expanded ? "Close" : "Open"} the application from ${app.applicant_full_name}`}
                      data-testid={`application-toggle-${app.id}`}
                      icon={
                        expanded ? (
                          <ChevronUp className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        )
                      }
                      fullWidthOnMobile
                    >
                      {expanded ? "Close" : "Open"}
                    </Button>
                  </div>
                  {expanded && (
                    <ApplicationDetail
                      api={api}
                      app={app}
                      canManage={canForBranch(me, "careers.applications", "manage", app.branch_id)}
                      onDirtyChange={onDetailDirty}
                      onSavingChange={onDetailSaving}
                      onSaved={(saved) => {
                        setApplications((prev) => prev.map((a) => (a.id === saved.id ? saved : a)));
                        // A list that was read before this save mustn't land after it: ask again.
                        if (loading) void load();
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <div
          data-testid="applications-pagination"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-4 py-3 sm:px-6"
        >
          <span className="text-sm tabular-nums text-neutral-700">
            Page {meta.page} of {meta.total_pages} · {meta.total_count}{" "}
            {meta.total_count === 1 ? "application" : "applications"}
          </span>
          <div className="flex items-center gap-2">
            <Button
              disabled={filters.page <= 1 || loading}
              onClick={() =>
                guard(() => setFilters((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) })))
              }
              icon={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}
            >
              Previous
            </Button>
            <Button
              disabled={filters.page >= meta.total_pages || loading}
              onClick={() =>
                guard(() =>
                  setFilters((prev) => ({
                    ...prev,
                    page: Math.min(meta.total_pages, prev.page + 1),
                  })),
                )
              }
            >
              Next
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={pendingAction !== null}
        title="Leave without saving?"
        message="The application you have open has changes that aren't saved. They'll be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setPendingAction(null)}
        onConfirm={() => {
          const action = pendingAction;
          setPendingAction(null);
          detailDirty.current = false;
          action?.();
        }}
      />
    </div>
  );
}
