import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ClipboardList, Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canForBranch } from "../lib/permissions";
import {
  filledQuestions,
  plural,
  questionChoiceProblem,
  questionProblems,
  usedByWords,
  withUids,
  type QuestionDraft,
} from "../lib/careerWords";
import type { AdminApplicationFormTemplate, AdminMeResponse, BranchRef } from "../types/admin";
import {
  ApiErrorMessage,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  InlineStatus,
  Select,
  TextArea,
  TextInput,
  Toast,
  useUnsavedChangesWarning,
} from "../ui";
import { FlaggedQuestionsNotice, FormPreview, QuestionsEditor } from "./CareerQuestions";

// The Forms tab (slice C1-HR): reusable sets of questions for jobs. Each form says how many jobs
// use it, can be previewed as applicants see it, and can't be deleted while an open or draft job
// uses it (the screen says so before anyone tries). Web addresses and question keys are made by
// the server and never shown.

interface Draft {
  name: string;
  branchId: string;
  description: string;
  questions: QuestionDraft[];
}

interface EditorProps {
  api: AdminApiClient;
  template: AdminApplicationFormTemplate | null;
  branches: BranchRef[];
  canManageGlobal: boolean;
  onSaved: (template: AdminApplicationFormTemplate, created: boolean) => void;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
  /** While a save is on its way, the list doesn't open or close editors. */
  onSavingChange: (saving: boolean) => void;
}

function TemplateEditor({
  api,
  template,
  branches,
  canManageGlobal,
  onSaved,
  onCancel,
  onDirtyChange,
  onSavingChange,
}: EditorProps) {
  const [initial] = useState<Draft>(() => ({
    name: template?.name ?? "",
    branchId: template
      ? String(template.branch_id ?? "")
      : canManageGlobal
        ? ""
        : String(branches[0]?.id ?? ""),
    description: template?.description ?? "",
    questions: withUids(template?.fields_json ?? []),
  }));
  const [draft, setDraft] = useState<Draft>(initial);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const [questionProblem, setQuestionProblem] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useUnsavedChangesWarning(dirty);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => onSavingChange(saving), [saving, onSavingChange]);
  useEffect(() => () => onSavingChange(false), [onSavingChange]);
  const idBase = template ? `tpl-${template.id}` : "new-tpl";

  async function save(event: FormEvent) {
    event.preventDefault();
    const choiceProblem = questionChoiceProblem(draft.questions);
    setNameProblem(draft.name.trim() ? null : "Give the form a name.");
    setQuestionProblem(choiceProblem);
    if (!draft.name.trim() || choiceProblem) return;
    setSaving(true);
    setError(null);
    try {
      const fields = filledQuestions(draft.questions);
      const res = template
        ? await api.updateApplicationFormTemplate(template.id, {
            name: draft.name.trim(),
            description: draft.description.trim() || null,
            fields_json: fields,
          })
        : await api.createApplicationFormTemplate({
            name: draft.name.trim(),
            branch_id: draft.branchId ? Number(draft.branchId) : null,
            description: draft.description.trim() || null,
            fields_json: fields,
            active: true,
          });
      onDirtyChange(false);
      onSaved(res.application_form_template, !template);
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
      data-testid={template ? `template-editor-${template.id}` : "template-editor-new"}
      className="border-t border-hairline bg-neutral-50 p-4 sm:p-6"
    >
      {/* Nothing can be changed while a save is on its way, so the save can't drop an edit. */}
      <fieldset disabled={saving} className="m-0 min-w-0 space-y-5 border-0 p-0">
        <h2 className="text-lg font-semibold text-neutral-950">
          {template ? `Change "${template.name}"` : "Make a form"}
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="Form name" id={`${idBase}-name`} error={nameProblem}>
            <TextInput
              value={draft.name}
              maxLength={160}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder="For example: Warehouse questions"
            />
          </Field>
          {template ? (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-neutral-800">Islands</p>
              <p className="flex min-h-11 items-center text-[15px] text-neutral-800">
                {template.branch_name ?? "All islands"}
              </p>
            </div>
          ) : canManageGlobal || branches.length > 1 ? (
            <Field label="Islands that can use it" id={`${idBase}-branch`}>
              <Select
                value={draft.branchId}
                onChange={(e) => setDraft((d) => ({ ...d, branchId: e.target.value }))}
              >
                {canManageGlobal && <option value="">All islands</option>}
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} only
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-neutral-800">Islands that can use it</p>
              <p
                data-testid="locked-template-branch-scope"
                className="flex min-h-11 items-center text-[15px] text-neutral-800"
              >
                {branches[0]?.name ?? "Your island"} only
              </p>
            </div>
          )}
        </div>
        <Field label="What it's for (optional)" id={`${idBase}-desc`}>
          <TextArea
            rows={2}
            value={draft.description}
            maxLength={2000}
            onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
          />
        </Field>
        <FlaggedQuestionsNotice
          flagged={template?.flagged_questions}
          what="This form"
          testId="template-editor-flagged"
        />
        <QuestionsEditor
          title="Questions on this form"
          questions={draft.questions}
          onChange={(questions) => setDraft((d) => ({ ...d, questions }))}
        />
        <div className="space-y-3">
          <Button
            icon={
              preview ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )
            }
            aria-expanded={preview}
            onClick={() => setPreview((p) => !p)}
          >
            {preview ? "Hide the preview" : "Preview the form"}
          </Button>
          {preview && <FormPreview questions={draft.questions} />}
        </div>
        {template && (template.jobs_count ?? 0) > 0 && (
          <InlineStatus tone="info">
            Changes show on the {plural(template.jobs_count ?? 0, "job", "jobs")} using this form.
            People who already applied keep the questions they answered.
          </InlineStatus>
        )}
        {questionProblem ? (
          <InlineStatus tone="error">{questionProblem}</InlineStatus>
        ) : refused ? (
          <InlineStatus tone="error">{refused}</InlineStatus>
        ) : (
          <ApiErrorMessage error={error} fallback="The form didn't save. Try again." />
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
            {template ? "Save changes" : "Save the form"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export interface CareersFormTemplatesProps {
  api: AdminApiClient;
  me: AdminMeResponse;
}

type Editing = number | "new" | null;

export function CareersFormTemplates({ api, me }: CareersFormTemplatesProps) {
  const [templates, setTemplates] = useState<AdminApplicationFormTemplate[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [canManageGlobal, setCanManageGlobal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [pendingEdit, setPendingEdit] = useState<Editing | undefined>(undefined);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<AdminApplicationFormTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>(null);
  const [toast, setToast] = useState<{ message: string; nonce: number } | null>(null);
  const dirty = useRef(false);
  const onDirtyChange = useCallback((next: boolean) => {
    dirty.current = next;
  }, []);
  const saving = useRef(false);
  // The form whose save is on its way: it can't be deleted meanwhile.
  const [savingEditor, setSavingEditor] = useState<Editing>(null);
  const editingRef = useRef<Editing>(null);
  editingRef.current = editing;
  const onSavingChange = useCallback((next: boolean) => {
    saving.current = next;
    setSavingEditor(next ? editingRef.current : null);
  }, []);
  // A list read before a save or delete can't land after it (and show the old name again).
  const listTicket = useRef(0);
  const settleList = () => {
    listTicket.current += 1;
    setLoading(false);
  };
  // Whether the form being deleted is open with unsaved changes (the dialog says they go too).
  const [deleteDropsDraft, setDeleteDropsDraft] = useState(false);

  const canWrite = (template: AdminApplicationFormTemplate) =>
    template.branch_id === null
      ? canManageGlobal
      : canForBranch(me, "careers.templates", "manage", template.branch_id);
  const canCreate = canManageGlobal || branches.length > 0;

  const load = useCallback(async () => {
    const ticket = ++listTicket.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listApplicationFormTemplates();
      if (ticket !== listTicket.current) return;
      setTemplates(res.application_form_templates);
      // New forms can only go to islands the person can write to (the manage scope).
      setBranches(res.manageable_branches ?? res.branches);
      setCanManageGlobal(res.can_manage_global);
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

  function requestEdit(next: Editing) {
    // While a save is on its way, editors don't open or close.
    if (next === editing || saving.current) return;
    if (dirty.current) setPendingEdit(next);
    else setEditing(next);
  }

  /** A save closes the editor that started it, never whichever is open by then. */
  function saved(template: AdminApplicationFormTemplate, created: boolean) {
    const from: Editing = created ? "new" : template.id;
    settleList();
    setTemplates((prev) =>
      created ? [...prev, template] : prev.map((t) => (t.id === template.id ? template : t)),
    );
    setEditing((current) => (current === from ? null : current));
    say(created ? `Saved the form "${template.name}".` : `Saved "${template.name}".`);
  }

  async function confirmDelete() {
    // Its save started after the dialog opened: wait for it, rather than delete the form under it.
    if (!deleting || (saving.current && savingEditor === deleting.id)) return;
    setBusy(true);
    setDeleteError(null);
    try {
      await api.deleteApplicationFormTemplate(deleting.id);
      settleList();
      setTemplates((prev) => prev.filter((t) => t.id !== deleting.id));
      if (editing === deleting.id) setEditing(null);
      say(`Deleted the form "${deleting.name}".`);
      setDeleting(null);
    } catch (err) {
      setDeleteError(err);
      // A job started using it since the list loaded: show the real count (Delete turns off).
      if (err instanceof AdminApiError && err.code === "template_in_use") void load();
    } finally {
      setBusy(false);
    }
  }

  const editorFor = (template: AdminApplicationFormTemplate | null) => (
    <TemplateEditor
      key={template ? template.id : "new"}
      api={api}
      template={template}
      branches={branches}
      canManageGlobal={canManageGlobal}
      onSaved={saved}
      onCancel={() => setEditing(null)}
      onDirtyChange={onDirtyChange}
      onSavingChange={onSavingChange}
    />
  );

  return (
    <div className="space-y-5" data-testid="hr-form-templates">
      <Toast
        message={toast?.message ?? null}
        nonce={toast?.nonce}
        onDismiss={() => setToast(null)}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] text-neutral-700">
          A form is a set of questions you can put on any job. People who already applied keep the
          questions they answered.
        </p>
        {canCreate && editing !== "new" && (
          <Button
            variant="primary"
            icon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => requestEdit("new")}
            fullWidthOnMobile
          >
            Make a form
          </Button>
        )}
      </div>

      {editing === "new" && <Card className="overflow-hidden p-0">{editorFor(null)}</Card>}

      {loadError !== null && (
        <ApiErrorMessage
          error={loadError}
          fallback="We couldn't load the forms. Try again."
          action={<Button onClick={() => void load()}>Try again</Button>}
        />
      )}

      <div
        className="overflow-hidden rounded-xl border border-hairline bg-white"
        aria-busy={loading || undefined}
      >
        {loading && templates.length === 0 ? (
          <p className="p-8 text-center text-[15px] text-neutral-600">Loading forms…</p>
        ) : templates.length === 0 ? (
          <EmptyState icon={<ClipboardList aria-hidden="true" />}>
            No forms yet. Make one to reuse the same questions on many jobs.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-hairline">
            {templates.map((template) => {
              const writable = canWrite(template);
              const inUse = template.active_jobs_count ?? 0;
              const previewing = previewId === template.id;
              return (
                <li key={template.id} data-testid={`admin-template-row-${template.slug}`}>
                  <div className="flex flex-col gap-3 p-4 sm:px-6 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge>{template.branch_name ?? "All islands"}</Badge>
                        {!template.active && <Badge tone="warning">Turned off</Badge>}
                        {(template.flagged_questions?.length ?? 0) > 0 && (
                          <Badge tone="warning">Question to fix</Badge>
                        )}
                      </div>
                      <p className="text-[15px] font-semibold break-words text-neutral-950">
                        {template.name}
                      </p>
                      {template.description && (
                        <p className="text-sm break-words text-neutral-600">
                          {template.description}
                        </p>
                      )}
                      <p
                        className="text-sm text-neutral-700"
                        data-testid={`template-usage-${template.id}`}
                      >
                        {plural(template.fields_json.length, "question", "questions")} ·{" "}
                        {usedByWords(template.jobs_count ?? 0)}
                      </p>
                      <FlaggedQuestionsNotice
                        flagged={template.flagged_questions}
                        what="This form"
                        testId={`template-flagged-${template.id}`}
                      />
                    </div>
                    <div className="flex flex-wrap items-start gap-2">
                      <Button
                        icon={
                          previewing ? (
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          )
                        }
                        aria-expanded={previewing}
                        aria-label={`${previewing ? "Hide the preview of" : "Preview"} ${template.name}`}
                        onClick={() => setPreviewId(previewing ? null : template.id)}
                      >
                        {previewing ? "Hide preview" : "Preview"}
                      </Button>
                      {writable ? (
                        <>
                          <Button
                            icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                            aria-expanded={editing === template.id}
                            aria-label={`${editing === template.id ? "Close" : "Change"} ${template.name}`}
                            onClick={() =>
                              requestEdit(editing === template.id ? null : template.id)
                            }
                          >
                            {editing === template.id ? "Close" : "Change"}
                          </Button>
                          <Button
                            variant="quiet"
                            icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                            aria-label={`Delete ${template.name}`}
                            disabled={inUse > 0 || savingEditor === template.id}
                            disabledReason={
                              inUse > 0
                                ? `Can't delete: ${plural(inUse, "open or draft job uses", "open or draft jobs use")} it.`
                                : undefined
                            }
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteDropsDraft(editing === template.id && dirty.current);
                              setDeleting(template);
                            }}
                          >
                            Delete
                          </Button>
                        </>
                      ) : (
                        <span
                          data-testid={`template-view-only-${template.id}`}
                          className="flex min-h-11 items-center text-sm text-neutral-600"
                        >
                          You can look but not change this form
                        </span>
                      )}
                    </div>
                  </div>
                  {previewing && (
                    <div className="px-4 pb-4 sm:px-6">
                      <FormPreview questions={template.fields_json} />
                    </div>
                  )}
                  {editing === template.id && editorFor(template)}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete the form "${deleting?.name ?? ""}"?`}
        message={
          (deleting?.jobs_count ?? 0) > 0
            ? `It can't be brought back. Only closed jobs use it, and applications already sent keep their answers.${deleteDropsDraft ? " Your unsaved changes to it are dropped." : ""}`
            : `It can't be brought back. No job uses it.${deleteDropsDraft ? " Your unsaved changes to it are dropped." : ""}`
        }
        confirmLabel="Delete the form"
        // The form's own save is on its way: wait for it before deleting.
        busy={busy || (deleting !== null && savingEditor === deleting.id)}
        busyLabel={
          !busy && deleting !== null && savingEditor === deleting.id
            ? "Saving your changes first…"
            : "Deleting…"
        }
        status={<ApiErrorMessage error={deleteError} fallback="That didn't work. Try again." />}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void confirmDelete()}
      />
      <ConfirmDialog
        open={pendingEdit !== undefined}
        title="Leave without saving?"
        message="The form you're changing has changes that aren't saved. They'll be lost."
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
