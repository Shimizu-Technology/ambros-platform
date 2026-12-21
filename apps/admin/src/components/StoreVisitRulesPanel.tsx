import { useEffect, useState, type FormEvent } from "react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import {
  LEAD_CHOICES,
  minutesWords,
  visitRulesFrom,
  WINDOW_CHOICES,
  type VisitRules,
} from "../lib/storeVisits";
import { Button, Field, InlineStatus, Section, Select, StatusSlot, TextInput } from "../ui";

/**
 * Slice R4: the store visit rules, under the daily limit on the Rules tab. A member books a store,
 * a day and a time window cut from that store's pickup hours. These rules apply to every store;
 * each store sets its own most-visits-per-time and closed dates under Pickup stores. Viewers see
 * the rules; people who manage the shop change them. Every change is in the Activity log.
 */

/** A choice list that always includes the saved value, even one set outside these choices. */
function withSaved(choices: number[], saved: number) {
  return choices.includes(saved) ? choices : [...choices, saved].sort((a, b) => a - b);
}

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

export function StoreVisitRulesPanel({
  api,
  canManage,
  initial,
  onDirtyChange,
}: {
  api: AdminApiClient;
  canManage: boolean;
  initial: VisitRules;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [saved, setSaved] = useState<VisitRules>(initial);
  const [form, setForm] = useState<VisitRules>(initial);
  const [daysText, setDaysText] = useState(String(initial.daysAhead));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const daysValue = /^\d+$/.test(daysText.trim()) ? Number(daysText.trim()) : NaN;
  const dirty =
    form.window !== saved.window ||
    form.sameDay !== saved.sameDay ||
    form.lead !== saved.lead ||
    form.missed !== saved.missed ||
    daysValue !== saved.daysAhead;
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setSaveError(null);
    if (!(daysValue >= 1 && daysValue <= 60)) {
      setFieldError("Type a whole number of days, from 1 to 60.");
      return;
    }
    setFieldError(null);
    setSaving(true);
    try {
      const res = await api.updateVisitRules({
        ...(form.window !== saved.window ? { rewards_visit_window_minutes: form.window } : {}),
        ...(daysValue !== saved.daysAhead ? { rewards_visit_days_ahead: daysValue } : {}),
        ...(form.sameDay !== saved.sameDay ? { rewards_visit_same_day: form.sameDay } : {}),
        ...(form.lead !== saved.lead ? { rewards_visit_lead_minutes: form.lead } : {}),
        ...(form.missed !== saved.missed ? { rewards_missed_visit_policy: form.missed } : {}),
      });
      const next = visitRulesFrom(res.reward_rules);
      setSaved(next);
      setForm(next);
      setDaysText(String(next.daysAhead));
      setNotice(
        "Saved. New bookings follow these rules now; visits already booked keep their time.",
      );
    } catch (err) {
      setSaveError(message(err, "We couldn't save the visit rules. Try again."));
    } finally {
      setSaving(false);
    }
  }

  const summary = [
    `Visit times are ${minutesWords(saved.window)} long`,
    `members book ${saved.sameDay ? "from today" : "from tomorrow"} up to ${saved.daysAhead} days ahead`,
    saved.lead === 0
      ? "any time that hasn't started can be booked"
      : `a time starting within ${minutesWords(saved.lead)} can't be booked`,
    saved.missed === "hold"
      ? "a missed visit keeps its points until the store rebooks it or returns them"
      : "a missed visit's points go back (at a no-show, or 7 days after the time)",
  ];

  return (
    <form onSubmit={save} noValidate data-testid="visit-rules">
      <Section
        id="visit-rules"
        title="Store visits"
        description="Members pick a store, a day and a time to pick up a reward. Times are Guam time. Each store sets its own most visits per time and closed dates under Pickup stores."
        footer={
          canManage ? (
            <div className="w-full space-y-3">
              <Button type="submit" loading={saving} loadingLabel="Saving…" disabled={!dirty}>
                Save visit rules
              </Button>
              <StatusSlot>
                {saveError && <InlineStatus tone="error">{saveError}</InlineStatus>}
                {notice && <InlineStatus tone="success">{notice}</InlineStatus>}
              </StatusSlot>
            </div>
          ) : undefined
        }
      >
        {canManage ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Visit time length"
              help="The store's pickup hours are cut into times this long."
            >
              <Select
                value={form.window}
                onChange={(e) => setForm((prev) => ({ ...prev, window: Number(e.target.value) }))}
              >
                {withSaved(WINDOW_CHOICES, saved.window).map((m) => (
                  <option key={m} value={m}>
                    {minutesWords(m)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Days ahead"
              help="From 1 to 60. Today counts as day 0."
              error={fieldError}
            >
              <TextInput
                inputMode="numeric"
                autoComplete="off"
                value={daysText}
                onChange={(e) => {
                  setDaysText(e.target.value);
                  setFieldError(null);
                  setNotice(null);
                }}
                className="max-w-xs"
              />
            </Field>
            <Field
              label="Same-day booking"
              help="Whether members can book a visit for today. Staff can always rebook into today."
            >
              <Select
                value={form.sameDay ? "on" : "off"}
                onChange={(e) => setForm((prev) => ({ ...prev, sameDay: e.target.value === "on" }))}
              >
                <option value="off">Off: members book from tomorrow</option>
                <option value="on">On: members can book today</option>
              </Select>
            </Field>
            <Field
              label="Booking cutoff"
              help="A time that starts sooner than this can't be booked or moved into."
            >
              <Select
                value={form.lead}
                onChange={(e) => setForm((prev) => ({ ...prev, lead: Number(e.target.value) }))}
              >
                {withSaved(LEAD_CHOICES, saved.lead).map((m) => (
                  <option key={m} value={m}>
                    {minutesWords(m)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Missed visits"
              help="What happens to the points when a member doesn't come."
            >
              <Select
                value={form.missed}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, missed: e.target.value as VisitRules["missed"] }))
                }
              >
                <option value="refund">
                  Give the points back (at a no-show, or 7 days after the time)
                </option>
                <option value="hold">Keep the points until staff rebook or return them</option>
              </Select>
            </Field>
          </div>
        ) : (
          <p className="text-sm text-neutral-600" data-testid="visit-rules-summary">
            {summary.join("; ")}. Only people who manage the Rewards shop can change these.
          </p>
        )}
      </Section>
    </form>
  );
}
