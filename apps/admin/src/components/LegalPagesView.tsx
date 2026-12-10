import { useCallback, useEffect, useState } from "react";
import { Eye, RotateCcw, Save, UserCheck } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import type { AdminLegalSettings, AdminLegalSettingsUpdateInput } from "../types/admin";
import {
  Button,
  ConfirmDialog,
  Field,
  InlineStatus,
  RichTextEditor,
  Section,
  StatusSlot,
  TextInput,
  Toast,
  friendlyApiError,
  useUnsavedChangesWarning,
} from "../ui";
import { ScreenHeader } from "./ScreenHeader";

/**
 * Legal pages (`admin.site_settings`, sensitive): the Terms of use, the Privacy policy, the
 * applicant privacy notice, the drinking notice, and the Current Guam age check. Sends only these
 * fields; the homepage has its own screen and permission.
 */
interface LegalPagesViewProps {
  api: AdminApiClient;
  canEdit?: boolean;
}

interface Draft {
  terms_markdown: string;
  privacy_markdown: string;
  applicant_privacy_notice: string;
  responsible_drinking_notice: string;
}

function draftFrom(settings: AdminLegalSettings): Draft {
  return {
    terms_markdown: settings.terms_markdown ?? "",
    privacy_markdown: settings.privacy_markdown ?? "",
    applicant_privacy_notice: settings.applicant_privacy_notice ?? "",
    responsible_drinking_notice: settings.responsible_drinking_notice ?? "",
  };
}

function sameDraft(a: Draft, b: Draft) {
  return (Object.keys(a) as Array<keyof Draft>).every((key) => a[key] === b[key]);
}

const GUAM_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: "Pacific/Guam",
  month: "short",
  day: "numeric",
  year: "numeric",
});

function LegalPagesViewBody({ api, canEdit = true }: LegalPagesViewProps) {
  const [saved, setSaved] = useState<AdminLegalSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [askAgainOpen, setAskAgainOpen] = useState(false);
  const [askingAgain, setAskingAgain] = useState(false);
  const [askAgainError, setAskAgainError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const record = (await api.getSiteSettings()).site_settings;
      setSaved(record);
      setDraft(draftFrom(record));
    } catch (err) {
      setLoadError(friendlyApiError(err, "We couldn't load the legal pages. Try again."));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = Boolean(saved && draft && !sameDraft(draft, draftFrom(saved)));
  useUnsavedChangesWarning(dirty);

  const update = (key: keyof Draft, value: string) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    if (error) setError(null);
  };

  const save = async () => {
    if (!draft || !canEdit || saving) return;
    const payload: AdminLegalSettingsUpdateInput = {
      terms_markdown: draft.terms_markdown.trim(),
      privacy_markdown: draft.privacy_markdown.trim(),
      applicant_privacy_notice: draft.applicant_privacy_notice.trim(),
      responsible_drinking_notice: draft.responsible_drinking_notice.trim(),
    };
    if (Object.values(payload).some((value) => !value)) {
      setError("Every legal page needs some text before it can be saved.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const record = (await api.updateSiteSettings(payload)).site_settings;
      setSaved(record);
      setDraft(draftFrom(record));
      // The Ambros legal pages read site_settings live, so the change is up as soon as it saves.
      setToast("Legal pages saved. They're on the website now.");
    } catch (err) {
      setError(friendlyApiError(err, "That didn't save. Try again."));
    } finally {
      setSaving(false);
    }
  };

  // Sends only the version, so unsaved edits to the pages stay in the form untouched.
  const askAgain = async () => {
    if (!saved) return;
    setAskingAgain(true);
    setAskAgainError(null);
    try {
      const record = (
        await api.updateSiteSettings({ age_gate_copy_version: saved.age_gate_copy_version + 1 })
      ).site_settings;
      setSaved(record);
      setAskAgainOpen(false);
      setToast("Done. Current Guam visitors will be asked to confirm their age again.");
    } catch (err) {
      setAskAgainError(friendlyApiError(err, "That didn't work. Try again."));
    } finally {
      setAskingAgain(false);
    }
  };

  if (loading) {
    return (
      <div aria-busy="true" className="space-y-4">
        <div className="h-48 rounded-xl border border-hairline bg-white" />
        <div className="h-48 rounded-xl border border-hairline bg-white" />
      </div>
    );
  }

  if (loadError || !draft || !saved) {
    return (
      <InlineStatus tone="error" action={<Button onClick={() => void load()}>Try again</Button>}>
        {loadError ?? "We couldn't load the legal pages. Try again."}
      </InlineStatus>
    );
  }

  const lastAsked = saved.age_gate_last_asked_at
    ? GUAM_DATE.format(new Date(saved.age_gate_last_asked_at))
    : null;
  const readOnly = !canEdit;

  return (
    <form
      className="space-y-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {readOnly && (
        <InlineStatus tone="info">
          <span className="inline-flex items-center gap-2">
            <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
            You can read these pages but not change them.
          </span>
        </InlineStatus>
      )}

      <Section
        id="legal-terms"
        title="Terms of use"
        description="Shown on the Ambros website's Terms of Use page."
      >
        <RichTextEditor
          label="Terms of use text"
          value={draft.terms_markdown}
          onChange={(value) => update("terms_markdown", value)}
          preset="full"
          size="roomy"
          disabled={readOnly}
          data-testid="legal-terms-editor"
        />
      </Section>

      <Section
        id="legal-privacy"
        title="Privacy policy"
        description="Shown on the Ambros website's Privacy page."
      >
        <RichTextEditor
          label="Privacy policy text"
          value={draft.privacy_markdown}
          onChange={(value) => update("privacy_markdown", value)}
          preset="full"
          size="roomy"
          disabled={readOnly}
          data-testid="legal-privacy-editor"
        />
      </Section>

      <Section
        id="legal-applicant"
        title="Applicant privacy notice"
        description="Shown on the Careers page, on every job application and on the Privacy page."
      >
        <RichTextEditor
          label="Applicant privacy notice text"
          value={draft.applicant_privacy_notice}
          onChange={(value) => update("applicant_privacy_notice", value)}
          preset="body"
          disabled={readOnly}
          data-testid="legal-applicant-editor"
        />
      </Section>

      <Section
        id="legal-drinking"
        title="Responsible drinking notice"
        description="One short line shown in the Ambros website footer and at the top of the Terms page."
      >
        <Field label="Notice">
          <TextInput
            value={draft.responsible_drinking_notice}
            onChange={(event) => update("responsible_drinking_notice", event.target.value)}
            disabled={readOnly}
          />
        </Field>
      </Section>

      {!readOnly && (
        <div className="space-y-3">
          <StatusSlot>{error && <InlineStatus tone="error">{error}</InlineStatus>}</StatusSlot>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              variant="secondary"
              icon={<RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />}
              disabled={!dirty || saving}
              onClick={() => {
                setDraft(draftFrom(saved));
                setError(null);
              }}
              fullWidthOnMobile
            >
              Undo my changes
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              icon={<Save className="h-4 w-4 shrink-0" aria-hidden="true" />}
              loading={saving}
              loadingLabel="Saving…"
              fullWidthOnMobile
            >
              Save legal pages
            </Button>
          </div>
        </div>
      )}

      <Section
        id="legal-age-check"
        title="Age check on Current Guam"
        description="After you change the age wording, ask everyone who already confirmed their age to confirm it again under the new wording. The Ambros website has no age check."
      >
        <p className="text-[15px] text-neutral-700" data-testid="age-check-last-asked">
          {lastAsked ? `Last asked on ${lastAsked}.` : "Visitors haven't been asked again yet."}
        </p>
        {!readOnly && (
          <Button
            icon={<UserCheck className="h-4 w-4 shrink-0" aria-hidden="true" />}
            // A long label: on the narrowest phones it may wrap rather than overflow the card.
            className="py-2.5 text-center whitespace-normal!"
            onClick={() => {
              setAskAgainError(null);
              setAskAgainOpen(true);
            }}
            fullWidthOnMobile
          >
            Ask visitors to confirm their age again
          </Button>
        )}
      </Section>

      <ConfirmDialog
        open={askAgainOpen}
        title="Ask visitors to confirm their age again?"
        message="Everyone on Current Guam who already confirmed their age will be asked once more, under the current wording. This can't be undone."
        confirmLabel="Ask again"
        tone="primary"
        busy={askingAgain}
        busyLabel="Asking…"
        onCancel={() => setAskAgainOpen(false)}
        onConfirm={() => void askAgain()}
        status={askAgainError ? <InlineStatus tone="error">{askAgainError}</InlineStatus> : null}
      />
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </form>
  );
}

/** The screen: its one header, then the editor (which may still be loading). */
export function LegalPagesView(props: LegalPagesViewProps) {
  return (
    <div className="space-y-6">
      <ScreenHeader section={"site_settings"} />
      <LegalPagesViewBody {...props} />
    </div>
  );
}
