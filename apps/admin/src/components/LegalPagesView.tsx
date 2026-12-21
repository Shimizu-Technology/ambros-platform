import { useCallback, useEffect, useState } from "react";
import { Eye, RotateCcw, Save, UserCheck } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import type { SitePage } from "../lib/siteLinks";
import type { AdminLegalSettings, AdminLegalSettingsUpdateInput } from "../types/admin";
import {
  Button,
  ConfirmDialog,
  Field,
  InlineStatus,
  RichTextEditor,
  Section,
  StatusSlot,
  TextArea,
  TextInput,
  Toast,
  friendlyApiError,
  useUnsavedChangesWarning,
} from "../ui";
import { OpenOnSite } from "./OpenOnSite";
import { ScreenHeader } from "./ScreenHeader";

/**
 * Legal pages (`admin.site_settings`, sensitive): for the Ambros website, the Terms of use, the
 * Privacy policy, the applicant privacy notice and the drinking notice; for Current Guam, the
 * Terms, the Privacy policy, the prize drawing official rules, the member support contact and the
 * age check. Each page shows
 * when its words last changed and links to the live page. Sends only these fields; the homepage
 * has its own screen and permission.
 */
interface LegalPagesViewProps {
  api: AdminApiClient;
  canEdit?: boolean;
}

interface Draft {
  terms_markdown: string;
  privacy_markdown: string;
  applicant_privacy_notice: string;
  eeo_statement: string;
  accommodation_contact: string;
  responsible_drinking_notice: string;
  current_terms_markdown: string;
  current_privacy_markdown: string;
  current_official_rules_markdown: string;
  current_support_email: string;
  current_support_phone: string;
  current_support_label: string;
}

const DRAFT_KEYS: Array<keyof Draft> = [
  "terms_markdown",
  "privacy_markdown",
  "applicant_privacy_notice",
  "eeo_statement",
  "accommodation_contact",
  "responsible_drinking_notice",
  "current_terms_markdown",
  "current_privacy_markdown",
  "current_official_rules_markdown",
  "current_support_email",
  "current_support_phone",
  "current_support_label",
];

/**
 * May be left empty: the accommodation contact then shows the headquarters phone (LC-18), and the
 * support email the island's public inbox.
 */
const SUPPORT_KEYS: Array<keyof Draft> = [
  "current_support_email",
  "current_support_phone",
  "current_support_label",
];
const OPTIONAL_KEYS: Array<keyof Draft> = ["accommodation_contact", ...SUPPORT_KEYS];
const EEO_KEYS: Array<keyof Draft> = ["eeo_statement", "accommodation_contact"];

function draftFrom(settings: AdminLegalSettings): Draft {
  return Object.fromEntries(
    DRAFT_KEYS.map((key) => [key, settings[key] ?? ""]),
  ) as unknown as Draft;
}

function sameDraft(a: Draft, b: Draft) {
  return DRAFT_KEYS.every((key) => a[key] === b[key]);
}

const GUAM_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: "Pacific/Guam",
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** "Last updated <Guam date>." and the link to the live page, under a page's heading. */
function PageFacts({
  updatedAt,
  page,
  name,
  testId,
}: {
  updatedAt: string | null | undefined;
  page: SitePage;
  name: string;
  testId: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="text-sm text-neutral-700" data-testid={testId}>
        {updatedAt
          ? `Last updated ${GUAM_DATE.format(new Date(updatedAt))}.`
          : "Not changed here yet."}
      </p>
      <OpenOnSite page={page} name={name} />
    </div>
  );
}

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
    if (!draft || !saved || !canEdit || saving) return;
    // A server without the equal opportunity fields (before LC-18) isn't sent them.
    // Nor one without the member support contact.
    const keys = DRAFT_KEYS.filter(
      (key) =>
        (!EEO_KEYS.includes(key) || "eeo_statement" in saved) &&
        (!SUPPORT_KEYS.includes(key) || "current_support_email" in saved),
    );
    const payload: AdminLegalSettingsUpdateInput = Object.fromEntries(
      keys.map((key) => [key, draft[key].trim() || (OPTIONAL_KEYS.includes(key) ? null : "")]),
    );
    if (keys.some((key) => !OPTIONAL_KEYS.includes(key) && !draft[key].trim())) {
      setError("Every legal page needs some text before it can be saved.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const record = (await api.updateSiteSettings(payload)).site_settings;
      setSaved(record);
      setDraft(draftFrom(record));
      // Both sites read their legal pages live, so the change is up as soon as it saves.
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
  const eeoSupported = "eeo_statement" in saved;
  const supportSupported = "current_support_email" in saved;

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

      <h2 className="text-lg font-bold text-neutral-950">Ambros website</h2>

      <Section
        id="legal-terms"
        headingLevel="h3"
        title="Terms of use"
        description="Shown on the Ambros website's Terms of Use page."
      >
        <PageFacts
          updatedAt={saved.terms_updated_at}
          page={{ site: "ambros", path: "/terms" }}
          name="Ambros Terms of use"
          testId="legal-terms-updated"
        />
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
        headingLevel="h3"
        title="Privacy policy"
        description="Shown on the Ambros website's Privacy page."
      >
        <PageFacts
          updatedAt={saved.privacy_updated_at}
          page={{ site: "ambros", path: "/privacy" }}
          name="Ambros Privacy policy"
          testId="legal-privacy-updated"
        />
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
        headingLevel="h3"
        title="Applicant privacy notice"
        description="Shown on the Careers page, on every job application and on the Privacy page."
      >
        <PageFacts
          updatedAt={saved.applicant_privacy_notice_updated_at}
          page={{ site: "ambros", path: "/privacy" }}
          name="Applicant privacy notice"
          testId="legal-applicant-updated"
        />
        <p className="text-sm text-neutral-700" data-testid="legal-applicant-version">
          Each application keeps the version the applicant agreed to. This is version{" "}
          <span className="font-semibold text-neutral-950">{saved.applicant_notice_version}</span>.
          Saving new words starts the next version.
        </p>
        <RichTextEditor
          label="Applicant privacy notice text"
          value={draft.applicant_privacy_notice}
          onChange={(value) => update("applicant_privacy_notice", value)}
          preset="body"
          disabled={readOnly}
          data-testid="legal-applicant-editor"
        />
      </Section>

      {/* Only when the server has the fields (LC-18); an older one would drop the edits. */}
      {eeoSupported && (
        <>
          <Section
            id="legal-eeo"
            headingLevel="h3"
            title="Equal opportunity statement"
            description="Shown on the Careers page, on every job's application and on the printed application."
          >
            <Field label="Statement" id="legal-eeo-statement">
              <TextArea
                rows={6}
                maxLength={1500}
                value={draft.eeo_statement}
                onChange={(event) => update("eeo_statement", event.target.value)}
                disabled={readOnly}
                required
                aria-required="true"
                data-testid="legal-eeo-statement"
              />
            </Field>
            <Field
              label="How to ask for an accommodation"
              id="legal-eeo-contact"
              help={`Shown after "To ask for an accommodation:". For example, an HR email and phone. Leave it empty to show: ${
                saved.accommodation_contact
                  ? "the headquarters phone"
                  : (saved.accommodation_contact_line ?? "the headquarters phone")
              }`}
            >
              <TextInput
                value={draft.accommodation_contact}
                maxLength={200}
                onChange={(event) => update("accommodation_contact", event.target.value)}
                disabled={readOnly}
                data-testid="legal-eeo-contact"
              />
            </Field>
          </Section>
        </>
      )}

      <Section
        id="legal-drinking"
        headingLevel="h3"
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

      <h2 className="pt-2 text-lg font-bold text-neutral-950">Current Guam</h2>

      <Section
        id="legal-current-terms"
        headingLevel="h3"
        title="Rewards terms"
        description="Shown on Current Guam's Terms page: who can join, points, pickup and prize drawings."
      >
        <PageFacts
          updatedAt={saved.current_terms_updated_at}
          page={{ site: "current", path: "/terms" }}
          name="Current Guam Terms"
          testId="legal-current-terms-updated"
        />
        <RichTextEditor
          label="Current Guam Terms text"
          value={draft.current_terms_markdown}
          onChange={(value) => update("current_terms_markdown", value)}
          preset="full"
          size="roomy"
          disabled={readOnly}
          data-testid="legal-current-terms-editor"
        />
      </Section>

      <Section
        id="legal-current-privacy"
        headingLevel="h3"
        title="Rewards privacy policy"
        description="Shown on Current Guam's Privacy page."
      >
        <PageFacts
          updatedAt={saved.current_privacy_updated_at}
          page={{ site: "current", path: "/privacy" }}
          name="Current Guam Privacy"
          testId="legal-current-privacy-updated"
        />
        <RichTextEditor
          label="Current Guam Privacy text"
          value={draft.current_privacy_markdown}
          onChange={(value) => update("current_privacy_markdown", value)}
          preset="full"
          size="roomy"
          disabled={readOnly}
          data-testid="legal-current-privacy-editor"
        />
      </Section>

      <Section
        id="legal-current-rules"
        headingLevel="h3"
        title="Prize drawing official rules"
        description="Shown on Current Guam's Official Rules page, including the free way to enter by mail. A prize drawing's rules link can point to this page."
      >
        <PageFacts
          updatedAt={saved.current_official_rules_updated_at}
          page={{ site: "current", path: "/rules" }}
          name="Official rules"
          testId="legal-current-rules-updated"
        />
        <RichTextEditor
          label="Official rules text"
          value={draft.current_official_rules_markdown}
          onChange={(value) => update("current_official_rules_markdown", value)}
          preset="full"
          size="roomy"
          disabled={readOnly}
          data-testid="legal-current-rules-editor"
        />
      </Section>

      {/* Only when the server has the fields; an older one would drop the edits. */}
      {supportSupported && (
        <Section
          id="legal-current-support"
          headingLevel="h3"
          title="Member support contact"
          description="How members reach Current Guam: shown in the Current Guam footer and in every “Contact Current Guam” message. The Terms page names it too; if you change it, update the Terms text above."
        >
          <Field
            label="Email"
            id="legal-support-email"
            help={`Leave it empty to show the island's public inbox${
              saved.member_support?.email && !saved.current_support_email
                ? ` (${saved.member_support.email})`
                : ""
            }.`}
          >
            <TextInput
              type="email"
              value={draft.current_support_email}
              maxLength={254}
              onChange={(event) => update("current_support_email", event.target.value)}
              disabled={readOnly}
              data-testid="legal-support-email"
            />
          </Field>
          <Field label="Phone (optional)" id="legal-support-phone">
            <TextInput
              type="tel"
              value={draft.current_support_phone}
              maxLength={40}
              onChange={(event) => update("current_support_phone", event.target.value)}
              disabled={readOnly}
              data-testid="legal-support-phone"
            />
          </Field>
          <Field
            label="Footer label (optional)"
            id="legal-support-label"
            help="The words before the contact in the footer. Leave it empty to show “Member support”."
          >
            <TextInput
              value={draft.current_support_label}
              maxLength={60}
              onChange={(event) => update("current_support_label", event.target.value)}
              disabled={readOnly}
              data-testid="legal-support-label"
            />
          </Field>
        </Section>
      )}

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
        headingLevel="h3"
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
