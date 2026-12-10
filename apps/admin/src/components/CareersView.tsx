import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileText,
  Lock,
  Paperclip,
  Plus,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canAny, canForBranch } from "../lib/permissions";
import type {
  AdminApplicationFormTemplate,
  AdminJobApplication,
  AdminJobApplicationDocument,
  AdminJobApplicationsMeta,
  AdminJobApplicationUpdateInput,
  AdminJobPosting,
  AdminJobTemplateRef,
  AdminMeResponse,
  BranchRef,
  CareerFieldDefinition,
  CareerFieldType,
  JobApplicationStatus,
  JobEmploymentType,
  JobPostingStatus,
  PermissionKey,
} from "../types/admin";
import { OpenOnSite } from "./OpenOnSite";
import { recordPages } from "../lib/siteLinks";
import { ScreenHeader } from "./ScreenHeader";
import { OptionList } from "../ui/OptionList";

type CareersTabId = "postings" | "applications" | "templates";

const FIELD_TYPE_OPTIONS: Array<{ value: CareerFieldType; label: string }> = [
  { value: "yes_no", label: "Yes / No" },
  { value: "text", label: "Short Text" },
  { value: "textarea", label: "Long Text" },
  { value: "select", label: "Dropdown Select" },
  { value: "checkbox", label: "Checkbox" },
  { value: "number", label: "Number" },
  { value: "date_month_year", label: "Month & Year (YYYY-MM)" },
];

const EMPLOYMENT_TYPE_OPTIONS: Array<{ value: JobEmploymentType; label: string }> = [
  { value: "full_time", label: "Full-Time" },
  { value: "part_time", label: "Part-Time" },
  { value: "seasonal", label: "Seasonal" },
  { value: "temporary", label: "Temporary" },
];

const JOB_STATUS_OPTIONS: JobPostingStatus[] = ["draft", "open", "closed"];
const APPLICATION_STATUS_OPTIONS: JobApplicationStatus[] = [
  "new",
  "reviewing",
  "interview",
  "closed",
];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Each tab, and its loader, needs `view` on its own permission (spec §3a). */
const CAREERS_TAB_PERMISSIONS: Record<CareersTabId, PermissionKey> = {
  postings: "careers.jobs",
  applications: "careers.applications",
  templates: "careers.templates",
};

/** The requested tab when it's permitted, otherwise the first permitted tab. */
function permittedTab(requested: CareersTabId, permitted: CareersTabId[]): CareersTabId {
  return permitted.includes(requested) ? requested : (permitted[0] ?? "postings");
}

function parseTabFromUrl(fallback: CareersTabId, permitted: CareersTabId[]): CareersTabId {
  if (typeof window === "undefined") return permittedTab(fallback, permitted);
  const raw = new URLSearchParams(window.location.search).get("tab");
  if (raw === "postings" || raw === "applications" || raw === "templates") {
    return permittedTab(raw, permitted);
  }
  return permittedTab(fallback, permitted);
}

function persistTabToUrl(tab: CareersTabId) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    if (tab !== "applications") {
      url.searchParams.delete("ref");
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    // Ignore history errors in restricted test environments
  }
}

function parseRefFromUrl(): string {
  if (typeof window === "undefined") return "";
  return (new URLSearchParams(window.location.search).get("ref") ?? "").trim();
}

function persistRefToUrl(ref: string) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    const trimmed = ref.trim();
    if (trimmed) {
      url.searchParams.set("ref", trimmed);
    } else {
      url.searchParams.delete("ref");
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    // Ignore history errors in restricted test environments
  }
}

function statusPillClass(status: string): string {
  switch (status) {
    case "open":
    case "interview":
      return "bg-emerald-100 text-emerald-900 border-emerald-200";
    case "reviewing":
      return "bg-sky-100 text-sky-900 border-sky-200";
    case "new":
      return "bg-amber-100 text-amber-900 border-amber-200";
    case "closed":
      return "bg-neutral-200 text-neutral-700 border-neutral-300";
    default:
      return "bg-neutral-100 text-neutral-800 border-neutral-200";
  }
}

function formatDocumentBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function friendlyDocumentTypeLabel(contentType: string): string {
  switch (contentType) {
    case "application/pdf":
      return "PDF";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return "DOCX";
    case "image/jpeg":
      return "JPG";
    case "image/png":
      return "PNG";
    case "image/heic":
    case "image/heif":
      return "HEIC";
    default:
      return contentType;
  }
}

interface FieldBuilderProps {
  idPrefix: string;
  fields: CareerFieldDefinition[];
  onChange: (next: CareerFieldDefinition[]) => void;
}

function FieldBuilder({ idPrefix, fields, onChange }: FieldBuilderProps) {
  function handleAddField() {
    const idx = fields.length + 1;
    onChange([
      ...fields,
      {
        key: `question_${idx}`,
        label: "",
        field_type: "yes_no",
        required: false,
      },
    ]);
  }

  function updateField(index: number, patch: Partial<CareerFieldDefinition>) {
    onChange(fields.map((field, i) => (i === index ? { ...field, ...patch } : field)));
  }

  function removeField(index: number) {
    onChange(fields.filter((_, i) => i !== index));
  }

  return (
    <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-neutral-700">
            Screening Questions
          </p>
          <p className="text-xs text-neutral-600">
            SSN, date of birth, government ID/license numbers, banking, and protected-class
            questions are automatically blocked.
          </p>
        </div>
        <button
          type="button"
          onClick={handleAddField}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-100"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add Question
        </button>
      </div>

      {fields.length === 0 ? (
        <p className="text-xs text-neutral-500">No custom questions configured yet.</p>
      ) : (
        <div className="space-y-3">
          {fields.map((field, index) => (
            <div
              key={`${idPrefix}-${index}`}
              className="rounded-lg border border-neutral-200 bg-white p-3 space-y-2.5"
            >
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-label-${index}`}
                    className="block text-xs font-medium text-neutral-700"
                  >
                    Question Label
                  </label>
                  <input
                    id={`${idPrefix}-label-${index}`}
                    type="text"
                    value={field.label}
                    onChange={(e) => updateField(index, { label: e.target.value })}
                    placeholder="e.g. Valid Guam Chauffeur's License?"
                    className="w-full rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm text-neutral-900"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-key-${index}`}
                    className="block text-xs font-medium text-neutral-700"
                  >
                    Field Key
                  </label>
                  <input
                    id={`${idPrefix}-key-${index}`}
                    type="text"
                    value={field.key}
                    onChange={(e) => updateField(index, { key: e.target.value })}
                    placeholder="e.g. chauffeur_license"
                    className="w-full rounded-md border border-neutral-300 px-2.5 py-1.5 font-mono text-xs text-neutral-900"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-type-${index}`}
                    className="block text-xs font-medium text-neutral-700"
                  >
                    Input Type
                  </label>
                  <select
                    id={`${idPrefix}-type-${index}`}
                    value={field.field_type}
                    onChange={(e) => {
                      const nextType = e.target.value as CareerFieldType;
                      updateField(index, {
                        field_type: nextType,
                        options:
                          nextType === "select" ? (field.options ?? ["Option 1"]) : undefined,
                      });
                    }}
                    className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900"
                  >
                    {FIELD_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {field.field_type === "select" && (
                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-options-${index}`}
                    className="block text-xs font-medium text-neutral-700"
                  >
                    Dropdown Options (comma-separated)
                  </label>
                  <input
                    id={`${idPrefix}-options-${index}`}
                    type="text"
                    value={(field.options ?? []).join(", ")}
                    onChange={(e) =>
                      updateField(index, {
                        options: e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    placeholder="Day Shift, Swing Shift, Flexible"
                    className="w-full rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm text-neutral-900"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-800">
                  <input
                    type="checkbox"
                    checked={field.required}
                    onChange={(e) => updateField(index, { required: e.target.checked })}
                    className="h-4 w-4 accent-[#e22526]"
                  />
                  Required answer
                </label>
                <button
                  type="button"
                  onClick={() => removeField(index)}
                  className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface CareersViewProps {
  api: AdminApiClient;
  me: AdminMeResponse;
  initialTab?: CareersTabId;
  resetNonce?: number;
}

export function CareersView({
  api,
  me,
  initialTab = "postings",
  resetNonce = 0,
}: CareersViewProps) {
  const canPostings = canAny(me, CAREERS_TAB_PERMISSIONS.postings, "view");
  const canApplications = canAny(me, CAREERS_TAB_PERMISSIONS.applications, "view");
  const canTemplates = canAny(me, CAREERS_TAB_PERMISSIONS.templates, "view");
  const canWriteTemplates = canAny(me, CAREERS_TAB_PERMISSIONS.templates, "manage");
  // Postings: the list follows view; creating and row actions need careers.jobs manage for the
  // branch involved.
  const canManagePosting = (branchId: number | null) =>
    canForBranch(me, CAREERS_TAB_PERMISSIONS.postings, "manage", branchId);
  const permittedTabsKey = [
    canPostings && "postings",
    canApplications && "applications",
    canTemplates && "templates",
  ]
    .filter(Boolean)
    .join(",");
  const permittedTabs = permittedTabsKey ? (permittedTabsKey.split(",") as CareersTabId[]) : [];
  const [activeTab, setActiveTab] = useState<CareersTabId>(() =>
    parseTabFromUrl(initialTab, permittedTabs),
  );
  const lastResetNonceRef = useRef(resetNonce);

  // Postings state
  const [postings, setPostings] = useState<AdminJobPosting[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [templateRefs, setTemplateRefs] = useState<AdminJobTemplateRef[]>([]);
  const [postingsLoading, setPostingsLoading] = useState(true);
  const [postingsError, setPostingsError] = useState<string | null>(null);
  const [postingFeedback, setPostingFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  // Create posting form
  const [showCreatePosting, setShowCreatePosting] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newBranchId, setNewBranchId] = useState<string>("");
  const [newTemplateId, setNewTemplateId] = useState<string>("");
  const [newDepartment, setNewDepartment] = useState("");
  const [newEmploymentType, setNewEmploymentType] = useState<JobEmploymentType>("full_time");
  const [newLocationLabel, setNewLocationLabel] = useState("");
  const [newSummary, setNewSummary] = useState("");
  const [newStatus, setNewStatus] = useState<JobPostingStatus>("draft");
  const [newCustomFields, setNewCustomFields] = useState<CareerFieldDefinition[]>([]);
  const [savingNewPosting, setSavingNewPosting] = useState(false);

  // Inline edit posting state (UI-07: expands below row)
  const [editingPostingId, setEditingPostingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDepartment, setEditDepartment] = useState("");
  const [editEmploymentType, setEditEmploymentType] = useState<JobEmploymentType>("full_time");
  const [editLocationLabel, setEditLocationLabel] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editStatus, setEditStatus] = useState<JobPostingStatus>("draft");
  const [editTemplateId, setEditTemplateId] = useState<string>("");
  const [editCustomFields, setEditCustomFields] = useState<CareerFieldDefinition[]>([]);
  const [savingEditPosting, setSavingEditPosting] = useState(false);
  const [confirmDeletePostingId, setConfirmDeletePostingId] = useState<number | null>(null);

  // Applications state (HR / Super Admin only)
  const [applications, setApplications] = useState<AdminJobApplication[]>([]);
  const [applicationsLoading, setApplicationsLoading] = useState(false);
  const [applicationsError, setApplicationsError] = useState<string | null>(null);
  const [applicationStatusFilter, setApplicationStatusFilter] = useState<string>("");
  const [applicationRefFilter, setApplicationRefFilter] = useState<string>(() => parseRefFromUrl());
  const [applicationPage, setApplicationPage] = useState<number>(1);
  const [applicationMeta, setApplicationMeta] = useState<AdminJobApplicationsMeta>({
    page: 1,
    per_page: 25,
    total_count: 0,
    total_pages: 1,
  });
  const autoExpandedRefKey = useRef<string>("");
  const [expandedAppId, setExpandedAppId] = useState<number | null>(null);
  const [appNotesDraft, setAppNotesDraft] = useState("");
  const [appStatusDraft, setAppStatusDraft] = useState<JobApplicationStatus>("new");
  const [appLegalHoldDraft, setAppLegalHoldDraft] = useState(false);
  const [appLegalHoldReasonDraft, setAppLegalHoldReasonDraft] = useState("");
  const [savingAppId, setSavingAppId] = useState<number | null>(null);
  const [downloadingDocId, setDownloadingDocId] = useState<number | null>(null);
  const [appFeedback, setAppFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  // Templates state (HR / Super Admin only)
  const [templates, setTemplates] = useState<AdminApplicationFormTemplate[]>([]);
  const [templateBranches, setTemplateBranches] = useState<BranchRef[]>([]);
  const [canManageGlobalTemplates, setCanManageGlobalTemplates] = useState(false);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [templateFeedback, setTemplateFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const [newTplName, setNewTplName] = useState("");
  const [newTplSlug, setNewTplSlug] = useState("");
  const [newTplBranchId, setNewTplBranchId] = useState<string>("");
  const [newTplDescription, setNewTplDescription] = useState("");
  const [newTplFields, setNewTplFields] = useState<CareerFieldDefinition[]>([]);
  const [savingNewTpl, setSavingNewTpl] = useState(false);
  const [editingTplId, setEditingTplId] = useState<number | null>(null);
  const [editTplName, setEditTplName] = useState("");
  const [editTplDescription, setEditTplDescription] = useState("");
  const [editTplFields, setEditTplFields] = useState<CareerFieldDefinition[]>([]);
  const [savingEditTpl, setSavingEditTpl] = useState(false);
  const [confirmDeleteTplId, setConfirmDeleteTplId] = useState<number | null>(null);

  useEffect(() => {
    const allowed = permittedTabsKey ? (permittedTabsKey.split(",") as CareersTabId[]) : [];
    const next = permittedTab(activeTab, allowed);
    if (next !== activeTab) setActiveTab(next);
  }, [permittedTabsKey, activeTab]);

  useEffect(() => {
    if (resetNonce === lastResetNonceRef.current) return;
    lastResetNonceRef.current = resetNonce;
    const allowed = permittedTabsKey ? (permittedTabsKey.split(",") as CareersTabId[]) : [];
    setActiveTab(permittedTab(initialTab, allowed));
    setApplicationRefFilter("");
    setApplicationPage(1);
    setExpandedAppId(null);
    autoExpandedRefKey.current = "";
  }, [resetNonce, initialTab, permittedTabsKey]);

  function handleSelectTab(next: CareersTabId) {
    if (!permittedTabs.includes(next)) return;
    setActiveTab(next);
    persistTabToUrl(next);
  }

  function handleStatusFilterChange(nextStatus: string) {
    setApplicationStatusFilter(nextStatus);
    setApplicationPage(1);
  }

  function handleRefFilterChange(nextRef: string) {
    setApplicationRefFilter(nextRef);
    setApplicationPage(1);
    persistRefToUrl(nextRef);
  }

  const loadPostings = useCallback(async () => {
    if (!canPostings) return;
    setPostingsLoading(true);
    setPostingsError(null);
    try {
      const res = await api.listJobPostings();
      setPostings(res.job_postings);
      setBranches(res.branches);
      setTemplateRefs(res.templates);
      const firstManageable = res.branches.find((b) =>
        canForBranch(me, CAREERS_TAB_PERMISSIONS.postings, "manage", b.id),
      );
      if (firstManageable) {
        setNewBranchId((prev) => prev || String(firstManageable.id));
      }
    } catch (err) {
      setPostingsError(
        err instanceof AdminApiError ? err.message : "Unable to load job postings right now.",
      );
    } finally {
      setPostingsLoading(false);
    }
  }, [api, canPostings, me]);

  const loadApplications = useCallback(async () => {
    if (!canApplications) return;
    setApplicationsLoading(true);
    setApplicationsError(null);
    try {
      const trimmedRef = applicationRefFilter.trim();
      const res = await api.listJobApplications({
        status: applicationStatusFilter || undefined,
        ref: trimmedRef || undefined,
        page: applicationPage,
        perPage: 25,
      });
      setApplications(res.job_applications);
      setApplicationMeta(
        res.meta ?? {
          page: applicationPage,
          per_page: 25,
          total_count: res.job_applications.length,
          total_pages: 1,
        },
      );

      if (trimmedRef && autoExpandedRefKey.current !== trimmedRef.toLowerCase()) {
        const matched = res.job_applications.find(
          (app) => app.public_reference.toLowerCase() === trimmedRef.toLowerCase(),
        );
        if (matched) {
          autoExpandedRefKey.current = trimmedRef.toLowerCase();
          setExpandedAppId(matched.id);
          setAppStatusDraft(matched.status);
          setAppNotesDraft(matched.internal_notes ?? "");
          setAppLegalHoldDraft(matched.legal_hold);
          setAppLegalHoldReasonDraft(matched.legal_hold_reason ?? "");
        }
      }
    } catch (err) {
      setApplicationsError(
        err instanceof AdminApiError ? err.message : "Unable to load applicant inbox right now.",
      );
    } finally {
      setApplicationsLoading(false);
    }
  }, [api, canApplications, applicationStatusFilter, applicationRefFilter, applicationPage]);

  const loadTemplates = useCallback(async () => {
    if (!canTemplates) return;
    setTemplatesLoading(true);
    setTemplatesError(null);
    try {
      const res = await api.listApplicationFormTemplates();
      setTemplates(res.application_form_templates);
      // The create picker offers only branches the person can write to (the manage scope).
      const writeBranches = res.manageable_branches ?? res.branches;
      setTemplateBranches(writeBranches);
      setCanManageGlobalTemplates(res.can_manage_global);
      if (!res.can_manage_global && writeBranches.length > 0) {
        setNewTplBranchId(String(writeBranches[0]!.id));
      }
    } catch (err) {
      setTemplatesError(
        err instanceof AdminApiError
          ? err.message
          : "Unable to load application templates right now.",
      );
    } finally {
      setTemplatesLoading(false);
    }
  }, [api, canTemplates]);

  useEffect(() => {
    void loadPostings();
  }, [loadPostings]);

  useEffect(() => {
    if (canApplications && activeTab === "applications") {
      void loadApplications();
    }
  }, [canApplications, activeTab, loadApplications]);

  useEffect(() => {
    if (canTemplates && activeTab === "templates") {
      void loadTemplates();
    }
  }, [canTemplates, activeTab, loadTemplates]);

  async function handleCreatePosting(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingNewPosting(true);
    setPostingFeedback(null);
    try {
      const res = await api.createJobPosting({
        branch_id: Number(newBranchId),
        application_form_template_id: newTemplateId ? Number(newTemplateId) : null,
        title: newTitle.trim(),
        slug: (newSlug.trim() || slugify(newTitle)).toLowerCase(),
        department: newDepartment.trim() || null,
        employment_type: newEmploymentType,
        location_label: newLocationLabel.trim() || null,
        summary: newSummary.trim(),
        status: newStatus,
        custom_fields_json: newCustomFields,
      });
      setPostings((prev) => [res.job_posting, ...prev]);
      setNewTitle("");
      setNewSlug("");
      setNewDepartment("");
      setNewLocationLabel("");
      setNewSummary("");
      setNewCustomFields([]);
      setShowCreatePosting(false);
      setPostingFeedback({ kind: "success", message: `Created "${res.job_posting.title}".` });
    } catch (err) {
      setPostingFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Could not create job posting.",
      });
    } finally {
      setSavingNewPosting(false);
    }
  }

  function startEditPosting(posting: AdminJobPosting) {
    if (editingPostingId === posting.id) {
      setEditingPostingId(null);
      return;
    }
    setEditingPostingId(posting.id);
    setEditTitle(posting.title);
    setEditDepartment(posting.department ?? "");
    setEditEmploymentType(posting.employment_type);
    setEditLocationLabel(posting.location_label ?? "");
    setEditSummary(posting.summary);
    setEditStatus(posting.status);
    setEditTemplateId(
      posting.application_form_template_id ? String(posting.application_form_template_id) : "",
    );
    setEditCustomFields(posting.custom_fields_json ?? []);
    setPostingFeedback(null);
  }

  async function handleSaveEditPosting(postingId: number) {
    setSavingEditPosting(true);
    setPostingFeedback(null);
    try {
      const res = await api.updateJobPosting(postingId, {
        title: editTitle.trim(),
        department: editDepartment.trim() || null,
        employment_type: editEmploymentType,
        location_label: editLocationLabel.trim() || null,
        summary: editSummary.trim(),
        status: editStatus,
        application_form_template_id: editTemplateId ? Number(editTemplateId) : null,
        custom_fields_json: editCustomFields,
      });
      setPostings((prev) => prev.map((p) => (p.id === postingId ? res.job_posting : p)));
      setEditingPostingId(null);
      setPostingFeedback({ kind: "success", message: `Updated "${res.job_posting.title}".` });
    } catch (err) {
      setPostingFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Could not update job posting.",
      });
    } finally {
      setSavingEditPosting(false);
    }
  }

  async function handleDeletePosting(postingId: number) {
    setPostingFeedback(null);
    try {
      await api.deleteJobPosting(postingId);
      setPostings((prev) => prev.filter((p) => p.id !== postingId));
      setConfirmDeletePostingId(null);
      setPostingFeedback({ kind: "success", message: "Job posting deleted." });
    } catch (err) {
      setConfirmDeletePostingId(null);
      setPostingFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Could not delete job posting.",
      });
    }
  }

  function toggleExpandApplication(app: AdminJobApplication) {
    if (expandedAppId === app.id) {
      setExpandedAppId(null);
      return;
    }
    setExpandedAppId(app.id);
    setAppStatusDraft(app.status);
    setAppNotesDraft(app.internal_notes ?? "");
    setAppLegalHoldDraft(app.legal_hold);
    setAppLegalHoldReasonDraft(app.legal_hold_reason ?? "");
    setAppFeedback(null);
  }

  async function handleSaveApplication(appId: number) {
    setSavingAppId(appId);
    setAppFeedback(null);
    try {
      const existing = applications.find((a) => a.id === appId);
      const nextLegalHoldReason = appLegalHoldDraft ? appLegalHoldReasonDraft.trim() || null : null;
      const existingLegalHoldReason = existing?.legal_hold
        ? existing.legal_hold_reason?.trim() || null
        : null;
      const legalHoldChanged =
        !existing ||
        appLegalHoldDraft !== existing.legal_hold ||
        nextLegalHoldReason !== existingLegalHoldReason;

      const payload: AdminJobApplicationUpdateInput = {
        status: appStatusDraft,
        internal_notes: appNotesDraft.trim() || null,
      };
      if (legalHoldChanged) {
        payload.legal_hold = appLegalHoldDraft;
        payload.legal_hold_reason = nextLegalHoldReason;
      }

      const res = await api.updateJobApplication(appId, payload);
      setApplications((prev) => prev.map((a) => (a.id === appId ? res.job_application : a)));
      setAppLegalHoldDraft(res.job_application.legal_hold);
      setAppLegalHoldReasonDraft(res.job_application.legal_hold_reason ?? "");
      setAppFeedback({
        kind: "success",
        message: `Updated ${res.job_application.public_reference} to ${res.job_application.status}.`,
      });
    } catch (err) {
      setAppFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Could not update application.",
      });
    } finally {
      setSavingAppId(null);
    }
  }

  async function handleDownloadDocument(applicationId: number, doc: AdminJobApplicationDocument) {
    if (!canApplications || downloadingDocId !== null) return;
    setDownloadingDocId(doc.id);
    setAppFeedback(null);
    try {
      const res = await api.downloadJobApplicationDocument(applicationId, doc.id, doc.filename);
      const downloadFilename = res.filename || doc.filename;
      if (
        typeof document !== "undefined" &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function"
      ) {
        const objectUrl = URL.createObjectURL(res.blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = downloadFilename;
          anchor.rel = "noopener noreferrer";
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
        } finally {
          if (typeof URL.revokeObjectURL === "function") {
            setTimeout(() => {
              URL.revokeObjectURL(objectUrl);
            }, 1000);
          }
        }
      }
      setAppFeedback({
        kind: "success",
        message: `Downloaded "${downloadFilename}" securely.`,
      });
    } catch (err) {
      setAppFeedback({
        kind: "error",
        message:
          err instanceof AdminApiError
            ? err.message
            : "Could not download applicant document right now.",
      });
    } finally {
      setDownloadingDocId(null);
    }
  }

  async function handleCreateTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingNewTpl(true);
    setTemplateFeedback(null);
    try {
      const targetBranchId = newTplBranchId
        ? Number(newTplBranchId)
        : canManageGlobalTemplates
          ? null
          : (templateBranches[0]?.id ?? null);

      const res = await api.createApplicationFormTemplate({
        name: newTplName.trim(),
        slug: (newTplSlug.trim() || slugify(newTplName)).toLowerCase(),
        branch_id: targetBranchId,
        description: newTplDescription.trim() || null,
        fields_json: newTplFields,
        active: true,
      });
      setTemplates((prev) => [...prev, res.application_form_template]);
      setNewTplName("");
      setNewTplSlug("");
      setNewTplDescription("");
      setNewTplFields([]);
      setTemplateFeedback({
        kind: "success",
        message: `Created template "${res.application_form_template.name}".`,
      });
    } catch (err) {
      setTemplateFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Could not create template.",
      });
    } finally {
      setSavingNewTpl(false);
    }
  }

  function startEditTemplate(template: AdminApplicationFormTemplate) {
    if (editingTplId === template.id) {
      setEditingTplId(null);
      return;
    }
    setEditingTplId(template.id);
    setEditTplName(template.name);
    setEditTplDescription(template.description ?? "");
    setEditTplFields(template.fields_json ?? []);
    setTemplateFeedback(null);
  }

  async function handleSaveEditTemplate(templateId: number) {
    setSavingEditTpl(true);
    setTemplateFeedback(null);
    try {
      const res = await api.updateApplicationFormTemplate(templateId, {
        name: editTplName.trim(),
        description: editTplDescription.trim() || null,
        fields_json: editTplFields,
      });
      setTemplates((prev) =>
        prev.map((t) => (t.id === templateId ? res.application_form_template : t)),
      );
      setEditingTplId(null);
      setTemplateFeedback({
        kind: "success",
        message: `Updated template "${res.application_form_template.name}".`,
      });
    } catch (err) {
      setTemplateFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Could not update template.",
      });
    } finally {
      setSavingEditTpl(false);
    }
  }

  async function handleDeleteTemplate(templateId: number) {
    setTemplateFeedback(null);
    try {
      await api.deleteApplicationFormTemplate(templateId);
      setTemplates((prev) => prev.filter((t) => t.id !== templateId));
      setConfirmDeleteTplId(null);
      setTemplateFeedback({ kind: "success", message: "Application form template deleted." });
    } catch (err) {
      setConfirmDeleteTplId(null);
      setTemplateFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Could not delete template.",
      });
    }
  }

  return (
    <section className="space-y-6">
      <ScreenHeader section="careers" />
      {/* Sub-Tabs for the permitted tabs when there's more than one (UI-01 single horizontal scroll row) */}
      {permittedTabs.length > 1 ? (
        <div
          role="tablist"
          aria-label="Careers workspace sections"
          data-scroll-row
          className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1"
        >
          {(
            [
              { id: "postings", label: "Jobs", icon: Briefcase },
              { id: "applications", label: "Applications", icon: FileText },
              { id: "templates", label: "Form templates", icon: SlidersHorizontal },
            ] as const
          )
            .filter((tab) => permittedTabs.includes(tab.id))
            .map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => handleSelectTab(tab.id)}
                  className={`inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                    selected
                      ? "border-neutral-950 bg-neutral-950 text-white"
                      : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50"
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
        </div>
      ) : permittedTabs.length === 1 && permittedTabs[0] === "postings" ? (
        <div
          data-testid="branch-manager-careers-scope"
          className="rounded-xl border border-neutral-200 bg-white px-5 py-4 text-sm text-neutral-700"
        >
          <strong className="font-semibold text-neutral-950">Branch Job Postings Scope:</strong> You
          can publish and update open roles for your assigned island branch. Applicant records and
          HR form templates are restricted to authorized HR staff.
        </div>
      ) : null}

      {/* TAB 1: JOB POSTINGS */}
      {canPostings && activeTab === "postings" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-neutral-950">Jobs</h2>
              <p className="text-sm text-neutral-600">
                Toggle positions between Draft, Open, and Closed or add role-specific screening
                questions.
              </p>
            </div>
            {branches.some((b) => canManagePosting(b.id)) && (
              <button
                type="button"
                onClick={() => setShowCreatePosting((prev) => !prev)}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{showCreatePosting ? "Close New Posting Form" : "New Job Posting"}</span>
              </button>
            )}
          </div>

          {postingFeedback && (
            <div
              role={postingFeedback.kind === "error" ? "alert" : "status"}
              className={`rounded-lg border px-4 py-3 text-sm font-medium ${
                postingFeedback.kind === "error"
                  ? "border-red-200 bg-red-50 text-red-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              {postingFeedback.message}
            </div>
          )}

          {showCreatePosting && (
            <form
              onSubmit={(e) => void handleCreatePosting(e)}
              className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4"
            >
              <h3 className="text-base font-bold text-neutral-950">Create Job Posting</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor="new-job-title"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Job Title
                  </label>
                  <input
                    id="new-job-title"
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="new-job-slug"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    URL Slug (optional)
                  </label>
                  <input
                    id="new-job-slug"
                    type="text"
                    value={newSlug}
                    onChange={(e) => setNewSlug(e.target.value)}
                    placeholder="auto-generated-from-title"
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="new-job-branch"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Island company
                  </label>
                  <select
                    id="new-job-branch"
                    value={newBranchId}
                    onChange={(e) => setNewBranchId(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                  >
                    {branches
                      .filter((branch) => canManagePosting(branch.id))
                      .map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="new-job-template"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Application Form Template
                  </label>
                  <select
                    id="new-job-template"
                    value={newTemplateId}
                    onChange={(e) => setNewTemplateId(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">None (custom questions only)</option>
                    <OptionList
                      items={templateRefs}
                      getId={(tpl) => tpl.id}
                      getText={(tpl) => tpl.name}
                    />
                  </select>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="new-job-dept"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Department
                  </label>
                  <input
                    id="new-job-dept"
                    type="text"
                    value={newDepartment}
                    onChange={(e) => setNewDepartment(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="new-job-type"
                      className="block text-xs font-semibold text-neutral-700"
                    >
                      Type
                    </label>
                    <select
                      id="new-job-type"
                      value={newEmploymentType}
                      onChange={(e) => setNewEmploymentType(e.target.value as JobEmploymentType)}
                      className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                    >
                      {EMPLOYMENT_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="new-job-status"
                      className="block text-xs font-semibold text-neutral-700"
                    >
                      Status
                    </label>
                    <select
                      id="new-job-status"
                      value={newStatus}
                      onChange={(e) => setNewStatus(e.target.value as JobPostingStatus)}
                      className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                    >
                      {JOB_STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {st.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="new-job-location"
                  className="block text-xs font-semibold text-neutral-700"
                >
                  Location Label
                </label>
                <input
                  id="new-job-location"
                  type="text"
                  value={newLocationLabel}
                  onChange={(e) => setNewLocationLabel(e.target.value)}
                  placeholder="Harmon Industrial Park, Guam"
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="new-job-summary"
                  className="block text-xs font-semibold text-neutral-700"
                >
                  Role Summary
                </label>
                <textarea
                  id="new-job-summary"
                  rows={3}
                  required
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                />
              </div>

              <FieldBuilder
                idPrefix="new-job-field"
                fields={newCustomFields}
                onChange={setNewCustomFields}
              />

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePosting(false)}
                  className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNewPosting}
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>{savingNewPosting ? "Creating…" : "Create Job Posting"}</span>
                </button>
              </div>
            </form>
          )}

          {postingsLoading ? (
            <p className="text-sm text-neutral-600">Loading job postings…</p>
          ) : postingsError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
            >
              {postingsError}
            </div>
          ) : postings.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600">
              No job postings created yet for your authorized branches.
            </div>
          ) : (
            <div className="space-y-3">
              {postings.map((posting) => {
                const isEditing = editingPostingId === posting.id;
                const isConfirmingDelete = confirmDeletePostingId === posting.id;
                return (
                  <div
                    key={posting.id}
                    data-testid={`admin-job-row-${posting.slug}`}
                    className="rounded-xl border border-neutral-200 bg-white overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${statusPillClass(posting.status)}`}
                          >
                            {posting.status}
                          </span>
                          <span className="text-xs font-medium text-neutral-600">
                            {posting.branch_name}
                          </span>
                          {posting.department && (
                            <span className="text-xs text-neutral-500">· {posting.department}</span>
                          )}
                        </div>
                        <p className="text-base font-bold text-neutral-950">{posting.title}</p>
                        <p className="text-xs text-neutral-500">
                          /{posting.slug} · {posting.custom_fields_json.length} custom{" "}
                          {posting.custom_fields_json.length === 1 ? "question" : "questions"}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <OpenOnSite page={recordPages.job(posting)} name={posting.title} />
                        {canManagePosting(posting.branch_id) ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEditPosting(posting)}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
                            >
                              <span>{isEditing ? "Close Editor" : "Edit"}</span>
                              {isEditing ? (
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                            {isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDeletePosting(posting.id)}
                                  className="min-h-9 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white"
                                >
                                  Confirm Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeletePostingId(null)}
                                  className="min-h-9 rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePostingId(posting.id)}
                                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <span
                            data-testid={`posting-view-only-${posting.id}`}
                            className="text-xs font-medium text-neutral-500"
                          >
                            View only
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Inline Edit Panel BELOW the row (UI-07) */}
                    {isEditing && (
                      <div className="border-t border-neutral-200 bg-neutral-50 p-4 space-y-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label
                              htmlFor={`edit-job-title-${posting.id}`}
                              className="block text-xs font-semibold text-neutral-700"
                            >
                              Job Title
                            </label>
                            <input
                              id={`edit-job-title-${posting.id}`}
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor={`edit-job-status-${posting.id}`}
                              className="block text-xs font-semibold text-neutral-700"
                            >
                              Status
                            </label>
                            <select
                              id={`edit-job-status-${posting.id}`}
                              value={editStatus}
                              onChange={(e) => setEditStatus(e.target.value as JobPostingStatus)}
                              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                            >
                              {JOB_STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st}>
                                  {st.toUpperCase()}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor={`edit-job-dept-${posting.id}`}
                              className="block text-xs font-semibold text-neutral-700"
                            >
                              Department
                            </label>
                            <input
                              id={`edit-job-dept-${posting.id}`}
                              type="text"
                              value={editDepartment}
                              onChange={(e) => setEditDepartment(e.target.value)}
                              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor={`edit-job-template-${posting.id}`}
                              className="block text-xs font-semibold text-neutral-700"
                            >
                              Form Template
                            </label>
                            <select
                              id={`edit-job-template-${posting.id}`}
                              value={editTemplateId}
                              onChange={(e) => setEditTemplateId(e.target.value)}
                              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                            >
                              <option value="">None</option>
                              <OptionList
                                items={templateRefs}
                                getId={(tpl) => tpl.id}
                                getText={(tpl) => tpl.name}
                              />
                            </select>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`edit-job-summary-${posting.id}`}
                            className="block text-xs font-semibold text-neutral-700"
                          >
                            Summary
                          </label>
                          <textarea
                            id={`edit-job-summary-${posting.id}`}
                            rows={3}
                            value={editSummary}
                            onChange={(e) => setEditSummary(e.target.value)}
                            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                          />
                        </div>

                        <FieldBuilder
                          idPrefix={`edit-job-field-${posting.id}`}
                          fields={editCustomFields}
                          onChange={setEditCustomFields}
                        />

                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingPostingId(null)}
                            className="min-h-9 rounded-lg border border-neutral-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-700"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingEditPosting}
                            onClick={() => void handleSaveEditPosting(posting.id)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                            style={{ backgroundColor: "var(--ambros-crimson)" }}
                          >
                            <Save className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{savingEditPosting ? "Saving…" : "Save Changes"}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: HR APPLICANT INBOX (careers.applications) */}
      {canApplications && activeTab === "applications" && (
        <div className="space-y-5" data-testid="hr-applicant-inbox">
          <div className="space-y-2">
            <h2 className="text-lg font-bold tracking-tight text-neutral-950">Applications</h2>
            <p className="text-sm text-neutral-600">
              Encrypted applicant records with preserved question snapshots and 12-month automatic
              retention.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filter applications by status"
              data-scroll-row
              className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1"
            >
              {["", ...APPLICATION_STATUS_OPTIONS].map((st) => {
                const selected = applicationStatusFilter === st;
                return (
                  <button
                    key={st || "all"}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleStatusFilterChange(st)}
                    className={`min-h-9 shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-1.5 text-xs font-semibold uppercase ${
                      selected
                        ? "border-neutral-950 bg-neutral-950 text-white"
                        : "border-neutral-300 bg-white text-neutral-800"
                    }`}
                  >
                    {st || "All"}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="application-ref-filter" className="sr-only">
                Filter by reference number
              </label>
              <input
                id="application-ref-filter"
                type="search"
                value={applicationRefFilter}
                onChange={(e) => handleRefFilterChange(e.target.value)}
                placeholder="Reference (APP-...)"
                className="min-h-9 w-52 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-mono text-xs text-neutral-900"
              />
              {applicationRefFilter.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => handleRefFilterChange("")}
                  className="min-h-9 rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {appFeedback && (
            <div
              role={appFeedback.kind === "error" ? "alert" : "status"}
              className={`rounded-lg border px-4 py-3 text-sm font-medium ${
                appFeedback.kind === "error"
                  ? "border-red-200 bg-red-50 text-red-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              {appFeedback.message}
            </div>
          )}

          {applicationsLoading ? (
            <p className="text-sm text-neutral-600">Loading applications…</p>
          ) : applicationsError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
            >
              {applicationsError}
            </div>
          ) : applications.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600">
              No employment applications match this filter right now.
            </div>
          ) : (
            <div className="space-y-3">
              {applications.map((app) => {
                const expanded = expandedAppId === app.id;
                return (
                  <div
                    key={app.id}
                    data-testid={`admin-application-row-${app.public_reference}`}
                    className="rounded-xl border border-neutral-200 bg-white overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-neutral-800">
                            {app.public_reference}
                          </span>
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${statusPillClass(app.status)}`}
                          >
                            {app.status}
                          </span>
                          {app.legal_hold && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-bold uppercase text-red-800">
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              Legal Hold
                            </span>
                          )}
                          {app.documents && app.documents.length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-neutral-300 bg-neutral-100 px-2.5 py-0.5 text-[11px] font-semibold text-neutral-800">
                              <Paperclip className="h-3 w-3" aria-hidden="true" />
                              {app.documents.length}{" "}
                              {app.documents.length === 1 ? "Attachment" : "Attachments"}
                            </span>
                          )}
                        </div>
                        <p className="text-base font-bold text-neutral-950">
                          {app.applicant_full_name}
                        </p>
                        <p className="text-xs text-neutral-600">
                          {app.job_title} · {app.branch_name} · Retain until{" "}
                          {new Date(app.retain_until).toLocaleDateString()}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleExpandApplication(app)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
                      >
                        <span>{expanded ? "Hide Details" : "Review Application"}</span>
                        {expanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    {/* Inline Application Review Drawer BELOW the row (UI-07) */}
                    {expanded && (
                      <div className="border-t border-neutral-200 bg-neutral-50 p-4 space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="rounded-lg border border-neutral-200 bg-white p-3.5 space-y-1 text-sm">
                            <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                              Applicant Contact (Encrypted at Rest)
                            </p>
                            <p className="font-semibold text-neutral-950">
                              {app.applicant_full_name}
                            </p>
                            <p className="text-neutral-700">{app.applicant_email}</p>
                            <p className="text-neutral-700">{app.applicant_phone}</p>
                            {app.applicant_address && (
                              <p className="text-neutral-600">{app.applicant_address}</p>
                            )}
                            <p className="pt-1 text-xs text-neutral-500">
                              Consent attested ({app.privacy_notice_version}) on{" "}
                              {new Date(app.consent_attested_at).toLocaleString()}
                            </p>
                          </div>

                          <div className="rounded-lg border border-neutral-200 bg-white p-3.5 space-y-2 text-sm">
                            <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                              Snapshotted Screening Answers
                            </p>
                            {app.answers_json.length === 0 ? (
                              <p className="text-xs text-neutral-500">
                                No screening questions were configured on this role.
                              </p>
                            ) : (
                              <dl className="space-y-2">
                                {app.answers_json.map((entry) => (
                                  <div key={entry.key}>
                                    <dt className="text-xs font-semibold text-neutral-700">
                                      {entry.label}
                                    </dt>
                                    <dd className="text-sm text-neutral-950">
                                      {entry.answer === null || entry.answer === ""
                                        ? "—"
                                        : String(entry.answer)}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            )}
                          </div>
                        </div>

                        {/* Attached Private Applicant Documents (HR / Super Admin only) */}
                        <div
                          data-testid={`application-documents-${app.id}`}
                          className="rounded-lg border border-neutral-200 bg-white p-3.5 space-y-2.5 text-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                              Attached Documents (Private Audited Download)
                            </p>
                            <span className="text-[11px] text-neutral-500">
                              60-second attachment links · logged in Audit Log
                            </span>
                          </div>
                          {!app.documents || app.documents.length === 0 ? (
                            <p className="text-xs text-neutral-500">
                              No résumé or supporting documents attached to this application.
                            </p>
                          ) : (
                            <ul className="divide-y divide-neutral-200">
                              {app.documents.map((doc) => (
                                <li
                                  key={doc.id}
                                  data-testid={`application-document-row-${doc.id}`}
                                  className="flex flex-wrap items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                                >
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <FileText
                                      className="h-4 w-4 shrink-0 text-neutral-600"
                                      aria-hidden="true"
                                    />
                                    <div className="min-w-0">
                                      <p className="truncate text-sm font-semibold text-neutral-950">
                                        {doc.filename}
                                      </p>
                                      <p className="text-xs text-neutral-600">
                                        {friendlyDocumentTypeLabel(doc.content_type)} ·{" "}
                                        {formatDocumentBytes(doc.byte_size)}
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    data-testid={`download-document-btn-${doc.id}`}
                                    disabled={downloadingDocId === doc.id}
                                    onClick={() => void handleDownloadDocument(app.id, doc)}
                                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-50 disabled:opacity-60"
                                  >
                                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>
                                      {downloadingDocId === doc.id
                                        ? "Preparing Link…"
                                        : "Download Document"}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        {/* Reviewing needs careers.applications manage for this branch; viewers keep
                            the details and document downloads above. */}
                        <fieldset
                          disabled={
                            !canForBranch(me, "careers.applications", "manage", app.branch_id)
                          }
                          data-testid={`app-review-fields-${app.id}`}
                          className="m-0 min-w-0 space-y-4 border-0 p-0"
                        >
                          <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-1">
                              <label
                                htmlFor={`app-status-${app.id}`}
                                className="block text-xs font-semibold text-neutral-700"
                              >
                                Pipeline Status
                              </label>
                              <select
                                id={`app-status-${app.id}`}
                                value={appStatusDraft}
                                onChange={(e) =>
                                  setAppStatusDraft(e.target.value as JobApplicationStatus)
                                }
                                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                              >
                                {APPLICATION_STATUS_OPTIONS.map((st) => (
                                  <option key={st} value={st}>
                                    {st.charAt(0).toUpperCase() + st.slice(1)}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="space-y-2 rounded-lg border border-neutral-200 bg-white p-3">
                              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-neutral-900">
                                <input
                                  type="checkbox"
                                  checked={appLegalHoldDraft}
                                  onChange={(e) => setAppLegalHoldDraft(e.target.checked)}
                                  className="h-4 w-4 accent-[#e22526]"
                                />
                                <ShieldAlert className="h-4 w-4 text-red-700" aria-hidden="true" />
                                <span>Place Legal Hold (excludes from 12-month purge)</span>
                              </label>
                              {appLegalHoldDraft && (
                                <input
                                  type="text"
                                  aria-label="Legal hold reason"
                                  value={appLegalHoldReasonDraft}
                                  onChange={(e) => setAppLegalHoldReasonDraft(e.target.value)}
                                  placeholder="Reason for legal hold preservation"
                                  className="w-full rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs"
                                />
                              )}
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`app-notes-${app.id}`}
                              className="block text-xs font-semibold text-neutral-700"
                            >
                              Internal HR Notes (Encrypted)
                            </label>
                            <textarea
                              id={`app-notes-${app.id}`}
                              rows={2}
                              value={appNotesDraft}
                              onChange={(e) => setAppNotesDraft(e.target.value)}
                              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={savingAppId === app.id}
                              onClick={() => void handleSaveApplication(app.id)}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                              style={{ backgroundColor: "var(--ambros-crimson)" }}
                            >
                              <Save className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {savingAppId === app.id ? "Saving…" : "Save Application Review"}
                              </span>
                            </button>
                          </div>
                        </fieldset>
                      </div>
                    )}
                  </div>
                );
              })}

              <div
                data-testid="applications-pagination"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-xs text-neutral-600"
              >
                <span className="tabular-nums">
                  Page {applicationMeta.page} of {applicationMeta.total_pages} (
                  {applicationMeta.total_count}{" "}
                  {applicationMeta.total_count === 1 ? "application" : "applications"})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={applicationMeta.page <= 1}
                    onClick={() => setApplicationPage((p) => Math.max(1, p - 1))}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={applicationMeta.page >= applicationMeta.total_pages}
                    onClick={() =>
                      setApplicationPage((p) => Math.min(applicationMeta.total_pages, p + 1))
                    }
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: APPLICATION FORM TEMPLATES (careers.templates) */}
      {canTemplates && activeTab === "templates" && (
        <div className="space-y-5" data-testid="hr-form-templates">
          <div className="space-y-1">
            <h2 className="text-lg font-bold tracking-tight text-neutral-950">Form templates</h2>
            <p className="text-sm text-neutral-600">
              Reusable screening question sets attached to job postings. Existing applications keep
              their original submitted question snapshots.
            </p>
          </div>

          {templateFeedback && (
            <div
              role={templateFeedback.kind === "error" ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm font-medium ${
                templateFeedback.kind === "error"
                  ? "border-red-200 bg-red-50 text-red-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              {templateFeedback.kind === "error" && (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{templateFeedback.message}</span>
            </div>
          )}

          {canWriteTemplates && (
            <form
              onSubmit={(e) => void handleCreateTemplate(e)}
              className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4"
            >
              <h3 className="text-base font-bold text-neutral-950">Create Form Template</h3>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1">
                  <label
                    htmlFor="new-tpl-name"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Template Name
                  </label>
                  <input
                    id="new-tpl-name"
                    type="text"
                    required
                    value={newTplName}
                    onChange={(e) => setNewTplName(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="new-tpl-slug"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Slug (optional)
                  </label>
                  <input
                    id="new-tpl-slug"
                    type="text"
                    value={newTplSlug}
                    onChange={(e) => setNewTplSlug(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="new-tpl-scope"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Template Scope
                  </label>
                  {canManageGlobalTemplates || templateBranches.length > 1 ? (
                    <select
                      id="new-tpl-scope"
                      value={newTplBranchId}
                      onChange={(e) => setNewTplBranchId(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                    >
                      {canManageGlobalTemplates && (
                        <option value="">Global (all four island companies)</option>
                      )}
                      {templateBranches.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p
                      data-testid="locked-template-branch-scope"
                      className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm font-medium text-neutral-800"
                    >
                      {templateBranches[0]?.name ?? "Assigned Branch"} (Branch-Scoped HR)
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="new-tpl-desc"
                  className="block text-xs font-semibold text-neutral-700"
                >
                  Description
                </label>
                <input
                  id="new-tpl-desc"
                  type="text"
                  value={newTplDescription}
                  onChange={(e) => setNewTplDescription(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                />
              </div>

              <FieldBuilder
                idPrefix="new-tpl-field"
                fields={newTplFields}
                onChange={setNewTplFields}
              />

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingNewTpl}
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{savingNewTpl ? "Saving…" : "Save Template"}</span>
                </button>
              </div>
            </form>
          )}

          {templatesLoading ? (
            <p className="text-sm text-neutral-600">Loading templates…</p>
          ) : templatesError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
            >
              {templatesError}
            </div>
          ) : (
            <div className="space-y-3">
              {templates.map((tpl) => {
                const isEditing = editingTplId === tpl.id;
                const isConfirmingDelete = confirmDeleteTplId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    data-testid={`admin-template-row-${tpl.slug}`}
                    className="rounded-xl border border-neutral-200 bg-white overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2.5 py-0.5 text-[11px] font-bold uppercase text-neutral-800">
                            {tpl.branch_name ?? "Global"}
                          </span>
                          <span className="font-mono text-xs text-neutral-500">{tpl.slug}</span>
                        </div>
                        <p className="text-base font-bold text-neutral-950">{tpl.name}</p>
                        <p className="text-xs text-neutral-600">
                          {tpl.fields_json.length}{" "}
                          {tpl.fields_json.length === 1 ? "question" : "questions"}
                        </p>
                      </div>

                      {(
                        tpl.branch_id === null
                          ? canManageGlobalTemplates
                          : canForBranch(me, "careers.templates", "manage", tpl.branch_id)
                      ) ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startEditTemplate(tpl)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
                          >
                            <span>{isEditing ? "Close Editor" : "Edit"}</span>
                            {isEditing ? (
                              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDeleteTemplate(tpl.id)}
                                className="min-h-9 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTplId(null)}
                                className="min-h-9 rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTplId(tpl.id)}
                              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <span
                          data-testid={`template-view-only-${tpl.id}`}
                          className="text-xs font-medium text-neutral-500"
                        >
                          View only
                        </span>
                      )}
                    </div>

                    {isEditing && (
                      <div className="border-t border-neutral-200 bg-neutral-50 p-4 space-y-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label
                              htmlFor={`edit-tpl-name-${tpl.id}`}
                              className="block text-xs font-semibold text-neutral-700"
                            >
                              Template Name
                            </label>
                            <input
                              id={`edit-tpl-name-${tpl.id}`}
                              type="text"
                              value={editTplName}
                              onChange={(e) => setEditTplName(e.target.value)}
                              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor={`edit-tpl-desc-${tpl.id}`}
                              className="block text-xs font-semibold text-neutral-700"
                            >
                              Description
                            </label>
                            <input
                              id={`edit-tpl-desc-${tpl.id}`}
                              type="text"
                              value={editTplDescription}
                              onChange={(e) => setEditTplDescription(e.target.value)}
                              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>
                        </div>

                        <FieldBuilder
                          idPrefix={`edit-tpl-field-${tpl.id}`}
                          fields={editTplFields}
                          onChange={setEditTplFields}
                        />

                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingTplId(null)}
                            className="min-h-9 rounded-lg border border-neutral-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-700"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingEditTpl}
                            onClick={() => void handleSaveEditTemplate(tpl.id)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                            style={{ backgroundColor: "var(--ambros-crimson)" }}
                          >
                            <Save className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{savingEditTpl ? "Saving…" : "Save Template"}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
