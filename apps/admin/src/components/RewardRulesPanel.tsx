import { useEffect, useState, type FormEvent } from "react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { formatPoints } from "../lib/members";
import { Button, Field, InlineStatus, Section, StatusSlot, TextInput } from "../ui";
import { visitRulesFrom, type VisitRules } from "../lib/storeVisits";
import { StoreVisitRulesPanel } from "./StoreVisitRulesPanel";

/**
 * Rewards shop, Daily limit tab (slice TB-dash): "Most points a member can use in one day". Blank
 * means no limit, which is how it starts. When set, the API refuses a redemption that would take
 * a member past it for the Guam day, and says how many points they have left today. Viewers see
 * the limit; people who manage the shop can change it. Every change is in the Activity log.
 * Slice R4 adds the store visit rules under it (StoreVisitRulesPanel), saved on their own.
 */

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

/** Whole points from 1 to 1,000,000, or blank for no limit; null when it isn't one of those. */
function parseLimit(text: string): { ok: true; value: number | null } | { ok: false } {
  const tidy = text.replace(/[\s,]/g, "");
  if (tidy === "") return { ok: true, value: null };
  if (!/^\d+$/.test(tidy)) return { ok: false };
  const value = Number(tidy);
  return value >= 1 && value <= 1_000_000 ? { ok: true, value } : { ok: false };
}

export function RewardRulesPanel({
  api,
  canManage,
  onDirtyChange,
}: {
  api: AdminApiClient;
  canManage: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [saved, setSaved] = useState<number | null | undefined>(undefined);
  const [text, setText] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [visitRules, setVisitRules] = useState<VisitRules | null>(null);
  const [visitDirty, setVisitDirty] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .getRewardRules()
      .then((res) => {
        if (!live) return;
        setSaved(res.reward_rules.rewards_daily_points_cap);
        setText(res.reward_rules.rewards_daily_points_cap?.toString() ?? "");
        setVisitRules(visitRulesFrom(res.reward_rules));
      })
      .catch(
        (err) => live && setLoadError(message(err, "We couldn't load the daily limit. Try again.")),
      );
    return () => {
      live = false;
    };
  }, [api]);

  const parsed = parseLimit(text);
  const dirty = saved !== undefined && (!parsed.ok || parsed.value !== saved);
  useEffect(() => onDirtyChange?.(dirty || visitDirty), [dirty, visitDirty, onDirtyChange]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setSaveError(null);
    if (!parsed.ok) {
      setFieldError(
        "Type a whole number of points, from 1 to 1,000,000, or leave it blank for no limit.",
      );
      return;
    }
    setFieldError(null);
    setSaving(true);
    try {
      const res = await api.updateRewardRules(parsed.value);
      const value = res.reward_rules.rewards_daily_points_cap;
      setSaved(value);
      setText(value?.toString() ?? "");
      setNotice(
        value
          ? `Saved. Members can now use up to ${formatPoints(value)} points a day.`
          : "Saved. There's no daily limit now.",
      );
    } catch (err) {
      setSaveError(message(err, "We couldn't save the daily limit. Try again."));
    } finally {
      setSaving(false);
    }
  }

  if (loadError) return <InlineStatus tone="error">{loadError}</InlineStatus>;
  if (saved === undefined) return <InlineStatus tone="info">Loading the daily limit…</InlineStatus>;

  const current = saved
    ? `Right now members can use up to ${formatPoints(saved)} points a day.`
    : "Right now there's no daily limit.";

  return (
    <div className="space-y-6">
      <form onSubmit={save} noValidate>
        <Section
          id="daily-limit"
          title="Most points a member can use in one day"
          // Fixed words: the saved limit shows in the box (or below, for viewers), so saving never
          // changes the height above Save.
          description="The day runs midnight to midnight, Guam time. A redemption that would take a member past it is refused, and none of their points are spent."
          footer={
            canManage ? (
              // The message goes under Save, in room kept for it, so Save never moves (UI-07).
              <div className="w-full space-y-3">
                <Button type="submit" loading={saving} loadingLabel="Saving…" disabled={!dirty}>
                  Save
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
            <Field
              label="Points a day"
              help="Leave it blank for no limit. Pickups and entries whose points went back don't count."
              error={fieldError}
            >
              <TextInput
                inputMode="numeric"
                autoComplete="off"
                placeholder="No limit"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setFieldError(null);
                  setNotice(null);
                }}
                className="max-w-xs"
              />
            </Field>
          ) : (
            <p className="text-sm text-neutral-600">
              {current} Only people who manage the Rewards shop can change it.
            </p>
          )}
        </Section>
      </form>
      {visitRules ? (
        <StoreVisitRulesPanel
          api={api}
          canManage={canManage}
          initial={visitRules}
          onDirtyChange={setVisitDirty}
        />
      ) : null}
    </div>
  );
}
