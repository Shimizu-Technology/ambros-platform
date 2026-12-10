import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import type { StaffSecuritySettings } from "../types/admin";
import { ConfirmDialog, InlineStatus, Toggle, friendlyApiError } from "../ui";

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
      setError(friendlyApiError(err, "That didn't save. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="staff-security-heading"
      data-testid="staff-security-panel"
      className="space-y-3 rounded-xl border border-hairline bg-white p-5 sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h3
            id="staff-security-heading"
            className="flex items-center gap-2 text-base font-bold text-neutral-950"
          >
            <ShieldCheck className="h-5 w-5 text-neutral-700" aria-hidden="true" />
            Require two-step sign-in
          </h3>
          <p id="staff-security-help" className="text-[15px] text-neutral-600">
            When on, Owners and anyone with access to sensitive areas ({areas}) must use an
            authenticator app.
          </p>
        </div>
        <Toggle
          checked={enabled}
          labelledBy="staff-security-heading"
          describedBy="staff-security-help"
          disabled={busy || confirming}
          onChange={(next) => (next ? setConfirming(true) : void save(false))}
        />
      </div>

      <p className="text-sm text-neutral-600" data-testid="staff-security-last-change">
        {current.updated_by && current.updated_at
          ? `${enabled ? "Turned on" : "Turned off"} by ${current.updated_by.full_name}, ${changedAt(current.updated_at)}.`
          : enabled
            ? "On."
            : "Off. Nobody has changed it yet."}
      </p>

      {error && <InlineStatus tone="error">{error}</InlineStatus>}

      <ConfirmDialog
        open={confirming}
        title="Turn on two-step sign-in?"
        message="Staff who haven't set up an authenticator app, including you, will be asked to set one up the next time they use the admin."
        confirmLabel="Turn on two-step sign-in"
        tone="primary"
        busy={busy}
        busyLabel="Turning on…"
        onConfirm={() => void save(true)}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
}
