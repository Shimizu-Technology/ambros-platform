import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { StaffSecuritySettings } from "../types/admin";

interface StaffSecurityPanelProps {
  api: AdminApiClient;
  settings: StaffSecuritySettings;
  /** Called after a save, so the staff list can refresh its two-step badges. */
  onSaved: (next: StaffSecuritySettings) => void;
}

function listOf(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function changedAt(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Pacific/Guam",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

/**
 * Owner-only "Require two-step sign-in" switch. Off by default. Turning it on asks first, because
 * staff without an authenticator app are sent to set one up; turning it off just saves.
 */
export function StaffSecurityPanel({ api, settings, onSaved }: StaffSecurityPanelProps) {
  const [current, setCurrent] = useState(settings);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCurrent(settings);
  }, [settings]);

  const enabled = current.require_staff_mfa;
  const areas = listOf(current.sensitive_permissions.map((permission) => permission.noun));

  async function save(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      const { staff_security_settings: saved } = await api.updateStaffSecuritySettings({
        require_staff_mfa: next,
      });
      setCurrent(saved);
      setConfirming(false);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : "That didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="staff-security-heading"
      data-testid="staff-security-panel"
      className="space-y-3 rounded-xl border bg-white p-4"
      style={{ borderColor: "var(--ambros-hairline)" }}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h3
            id="staff-security-heading"
            className="flex items-center gap-2 text-sm font-bold text-neutral-950"
          >
            <ShieldCheck className="h-4 w-4 text-neutral-700" aria-hidden="true" />
            Require two-step sign-in
          </h3>
          <p id="staff-security-help" className="text-sm text-neutral-600">
            When on, Owners and anyone with access to sensitive areas ({areas}) must use an
            authenticator app.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-labelledby="staff-security-heading"
          aria-describedby="staff-security-help"
          disabled={busy || confirming}
          onClick={() => (enabled ? void save(false) : setConfirming(true))}
          className={`relative inline-flex h-11 w-16 shrink-0 items-center rounded-full border-2 transition-colors disabled:opacity-60 ${
            enabled ? "border-emerald-700 bg-emerald-700" : "border-neutral-300 bg-neutral-200"
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-block h-8 w-8 rounded-full bg-white shadow transition-transform ${
              enabled ? "translate-x-6" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {confirming && (
        <div
          role="alertdialog"
          aria-label="Turn on two-step sign-in?"
          className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4"
        >
          <p className="text-sm text-amber-900">
            Staff who haven't set up an authenticator app, including you, will be asked to set one
            up the next time they use the admin.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(true)}
              className="inline-flex min-h-11 items-center rounded-lg bg-neutral-950 px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              Turn on two-step sign-in
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className="inline-flex min-h-11 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <p className="text-xs text-neutral-500" data-testid="staff-security-last-change">
        {current.updated_by && current.updated_at
          ? `${enabled ? "Turned on" : "Turned off"} by ${current.updated_by.full_name}, ${changedAt(current.updated_at)}.`
          : enabled
            ? "On."
            : "Off. Nobody has changed it yet."}
      </p>

      {error && (
        <p role="alert" className="text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
