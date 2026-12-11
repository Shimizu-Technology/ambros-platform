import { useEffect, useState } from "react";
import type { AdminApiClient } from "../lib/api";
import { SEGMENT_KINDS, completeSegment, segmentOfKind } from "../lib/campaigns";
import type {
  AdminCampaignOptions,
  AdminSegmentPreview,
  CampaignSegment,
  CampaignSegmentKind,
} from "../types/admin";
import { Field, InlineStatus, Select, TextInput, friendlyApiError } from "../ui";

/**
 * "Who gets it": the audience choice and, under it, how many members that is, how many could get
 * the email today and why the rest can't, with a few masked member codes. The count is worked out
 * on the server from the members' own records each time.
 */
export function SegmentPicker({
  api,
  options,
  value,
  onChange,
  disabled,
}: {
  api: AdminApiClient;
  options: AdminCampaignOptions | null;
  value: CampaignSegment;
  onChange: (segment: CampaignSegment) => void;
  disabled: boolean;
}) {
  const [preview, setPreview] = useState<AdminSegmentPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const ready = completeSegment(value);
  const key = ready ? JSON.stringify(ready) : null;

  useEffect(() => {
    if (!key) {
      setPreview(null);
      return;
    }
    let live = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api
        .previewSegment(JSON.parse(key) as CampaignSegment)
        .then((result) => {
          if (!live) return;
          setPreview(result);
          setError(null);
        })
        .catch((err: unknown) => {
          if (!live) return;
          setPreview(null);
          setError(friendlyApiError(err, "We couldn't count who gets it. Try again."));
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    }, 400);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, key]);

  const set = (patch: Partial<CampaignSegment>) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-3" data-testid="segment-picker">
      <Field label="Who gets it">
        <Select
          value={value.kind}
          disabled={disabled}
          onChange={(event) => onChange(segmentOfKind(event.target.value as CampaignSegmentKind))}
          data-testid="segment-kind"
        >
          {SEGMENT_KINDS.map((option) => (
            <option key={option.kind} value={option.kind}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>

      {value.kind === "island" && (
        <Field label="Island" help="Members whose phone number is from this island.">
          <Select
            value={value.branch_id ?? ""}
            disabled={disabled}
            onChange={(event) => set({ branch_id: Number(event.target.value) || null })}
            data-testid="segment-island"
          >
            <option value="">Choose an island</option>
            {options?.islands.map((island) => (
              <option key={island.id} value={island.id}>
                {island.name}
              </option>
            ))}
          </Select>
        </Field>
      )}

      {value.kind === "drawing_entrants" && (
        <Field label="Which drawing">
          <Select
            value={value.reward_item_id ?? ""}
            disabled={disabled}
            onChange={(event) => set({ reward_item_id: Number(event.target.value) || null })}
          >
            <option value="">Any prize drawing</option>
            {options?.drawings.map((drawing) => (
              <option key={drawing.id} value={drawing.id}>
                {drawing.title}
              </option>
            ))}
          </Select>
        </Field>
      )}

      {(value.kind === "redeemed_recently" || value.kind === "inactive") && (
        <Field
          label="In the last how many days"
          help="From 1 to 365."
          error={ready ? null : "Type a number of days from 1 to 365."}
        >
          <TextInput
            type="number"
            inputMode="numeric"
            min={1}
            max={365}
            value={value.days ?? ""}
            disabled={disabled}
            onChange={(event) => set({ days: Number(event.target.value) || null })}
            data-testid="segment-days"
          />
        </Field>
      )}

      {value.kind === "notify_waiting" && (
        <Field
          label="Waiting for"
          help={
            options && options.notify_targets.length === 0
              ? "Nobody is waiting on Notify me right now."
              : undefined
          }
        >
          <Select
            value={value.target_id ? `${value.target_type}:${value.target_id}` : ""}
            disabled={disabled}
            onChange={(event) => {
              const [type, id] = event.target.value.split(":");
              set({
                target_type: (type as "promotion" | "reward_item") || null,
                target_id: Number(id) || null,
              });
            }}
          >
            <option value="">Choose a promotion or prize</option>
            {options?.notify_targets.map((target) => (
              <option
                key={`${target.target_type}:${target.target_id}`}
                value={`${target.target_type}:${target.target_id}`}
              >
                {target.title} ({target.waiting} waiting)
              </option>
            ))}
          </Select>
        </Field>
      )}

      {value.kind === "list" && (
        <Field
          label="Which list"
          help={
            options && options.lists.length === 0
              ? "No lists yet. Import one on the Lists tab."
              : undefined
          }
        >
          <Select
            value={value.member_list_id ?? ""}
            disabled={disabled}
            onChange={(event) => set({ member_list_id: Number(event.target.value) || null })}
          >
            <option value="">Choose a list</option>
            {options?.lists.map((list) => (
              <option key={list.id} value={list.id}>
                {list.name} ({list.matched_count} members)
              </option>
            ))}
          </Select>
        </Field>
      )}

      <div aria-live="polite" data-testid="segment-preview">
        {error ? (
          <InlineStatus tone="error">{error}</InlineStatus>
        ) : !ready ? null : loading && !preview ? (
          <p className="text-sm text-neutral-600">Counting…</p>
        ) : preview ? (
          <div className="space-y-2 rounded-lg border border-hairline bg-neutral-50 px-4 py-3 text-[15px]">
            <p className="font-semibold text-neutral-950" data-testid="segment-eligible">
              {preview.eligible_count} of {preview.count} could get this email today.
            </p>
            {preview.not_eligible.length > 0 && (
              <ul className="space-y-0.5 text-sm text-neutral-700">
                {preview.not_eligible.map((row) => (
                  <li key={row.reason}>
                    {row.count} won't: {row.words.toLowerCase()}
                  </li>
                ))}
              </ul>
            )}
            {preview.sample.length > 0 && (
              <p className="text-sm text-neutral-600">
                For example: <span className="font-mono">{preview.sample.join(", ")}</span>
              </p>
            )}
            <p className="text-sm text-neutral-600">
              We check again when it sends. Anyone who got another email from us too recently is
              skipped then.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
