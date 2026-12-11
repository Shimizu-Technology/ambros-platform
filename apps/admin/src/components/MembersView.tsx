import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ExternalLink, Search, UserSearch } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import {
  LOOKUP_HELP,
  classifyLookup,
  formatPoints,
  memberSince,
  redemptionTimeline,
  signedPoints,
} from "../lib/members";
import { guamTime, statusChip } from "../lib/rewardPickups";
import type {
  AdminMember,
  AdminMemberDetail,
  AdminMemberLedgerRow,
  AdminMemberRedemption,
} from "../types/admin";
import { Badge, Button, EmptyState, Field, InlineStatus, TabRow, TextInput } from "../ui";
import { MemberActions } from "./MemberActions";
import { ScreenHeader } from "./ScreenHeader";

/**
 * Members (slice M1, `current.members`). One box: staff type a member's whole phone number, their
 * member code or a pickup code, and see that one member's points and pickups. There is no list of
 * members and no partial match. The member shows by a masked code and masked phone; the box is
 * cleared after each lookup so the number doesn't stay on screen.
 */
type Tab = "points" | "history" | "pickups" | "contact";

interface Loaded {
  member: AdminMember;
  ledger: AdminMemberLedgerRow[];
  ledgerNext: string | null;
  redemptions: AdminMemberRedemption[];
  redemptionsNext: string | null;
}

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

export function MembersView({
  api,
  onOpenPickup,
  canAdjust = false,
  canManageAccount = false,
  isOwner = false,
}: {
  api: AdminApiClient;
  /** Opens the Rewards shop's Pickups tab on this one pickup (only for staff who can see it). */
  onOpenPickup?: (code: string) => void;
  /** Slice M2: current.member_points (change points). */
  canAdjust?: boolean;
  /** Slice M2: current.member_accounts (pause, unpause, close). */
  canManageAccount?: boolean;
  /** Owners aren't held to the 500-point limit. */
  isOwner?: boolean;
}) {
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [tab, setTab] = useState<Tab>("points");
  const [moreBusy, setMoreBusy] = useState<"ledger" | "redemptions" | null>(null);
  // A failed "Show more" belongs to one list of one member: it never shows on the other tab, or
  // after a new lookup.
  const [moreError, setMoreError] = useState<{
    memberId: string;
    which: "ledger" | "redemptions";
    text: string;
  } | null>(null);
  const latest = useRef(0);

  async function lookup(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setSaved(null);
    setError(null);
    const input = classifyLookup(text);
    if (!input) {
      setFieldError(LOOKUP_HELP);
      return;
    }
    setFieldError(null);
    const ticket = ++latest.current;
    setSearching(true);
    try {
      const { member } = await api.lookupMember(input);
      const detail = await api.getMember(member.id);
      if (ticket !== latest.current) return;
      setLoaded({
        member: detail.member,
        ledger: detail.ledger,
        ledgerNext: detail.ledger_next,
        redemptions: detail.redemptions,
        redemptionsNext: detail.redemptions_next,
      });
      setTab("points");
      setMoreError(null);
      setText("");
    } catch (err) {
      if (ticket !== latest.current) return;
      setLoaded(null);
      if (err instanceof AdminApiError && err.status === 404) setNotice(err.message);
      else if (err instanceof AdminApiError && err.status === 422) setFieldError(err.message);
      else setError(message(err, "We couldn't look that up. Check your connection and try again."));
    } finally {
      if (ticket === latest.current) setSearching(false);
    }
  }

  // After a change: the server's page as it is now (first page of each list again).
  function applyChange(detail: AdminMemberDetail, text: string) {
    latest.current++;
    setLoaded({
      member: detail.member,
      ledger: detail.ledger,
      ledgerNext: detail.ledger_next,
      redemptions: detail.redemptions,
      redemptionsNext: detail.redemptions_next,
    });
    setMoreError(null);
    setSaved(text);
  }

  function applyClosed(text: string) {
    latest.current++;
    setLoaded(null);
    setMoreError(null);
    setSaved(null);
    setNotice(text);
  }

  async function showMore(which: "ledger" | "redemptions") {
    if (!loaded) return;
    const memberId = loaded.member.id;
    setMoreBusy(which);
    setMoreError(null);
    try {
      if (which === "ledger" && loaded.ledgerNext) {
        const page = await api.listMemberLedger(memberId, loaded.ledgerNext);
        setLoaded((cur) =>
          cur && cur.member.id === memberId
            ? { ...cur, ledger: [...cur.ledger, ...page.ledger], ledgerNext: page.ledger_next }
            : cur,
        );
      } else if (which === "redemptions" && loaded.redemptionsNext) {
        const page = await api.listMemberRedemptions(memberId, loaded.redemptionsNext);
        setLoaded((cur) =>
          cur && cur.member.id === memberId
            ? {
                ...cur,
                redemptions: [...cur.redemptions, ...page.redemptions],
                redemptionsNext: page.redemptions_next,
              }
            : cur,
        );
      }
    } catch (err) {
      setMoreError({
        memberId,
        which,
        text:
          err instanceof AdminApiError && err.status === 404
            ? "This page has timed out. Look the member up again to see more."
            : message(err, "We couldn't load more. Try again."),
      });
    } finally {
      setMoreBusy(null);
    }
  }

  return (
    <section className="space-y-6" data-testid="members-view">
      <ScreenHeader section="members" />
      <form
        role="search"
        aria-label="Look up a member"
        onSubmit={lookup}
        className="space-y-3 rounded-xl border border-hairline bg-white p-4"
        noValidate
      >
        <Field
          label="Phone number, member code or pickup code"
          help="Type the whole number or code. We never show the full phone number."
          error={fieldError}
        >
          <TextInput
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="search"
            data-testid="member-lookup-input"
          />
        </Field>
        <Button
          type="submit"
          variant="primary"
          icon={<Search aria-hidden="true" />}
          loading={searching}
          loadingLabel="Looking up…"
          fullWidthOnMobile
        >
          Look up
        </Button>
      </form>

      {notice && (
        <InlineStatus tone="info" data-testid="member-not-found">
          {notice}
        </InlineStatus>
      )}
      {error && <InlineStatus tone="error">{error}</InlineStatus>}
      {saved && loaded && (
        <InlineStatus tone="success" data-testid="member-saved">
          {saved}
        </InlineStatus>
      )}

      {loaded ? (
        <MemberDetail
          actions={
            <MemberActions
              api={api}
              member={loaded.member}
              canAdjust={canAdjust}
              canManageAccount={canManageAccount}
              isOwner={isOwner}
              onChanged={applyChange}
              onClosed={applyClosed}
            />
          }
          loaded={loaded}
          tab={tab}
          onTab={setTab}
          onMore={showMore}
          moreBusy={moreBusy}
          moreError={moreError && moreError.memberId === loaded.member.id ? moreError : null}
          onOpenPickup={onOpenPickup}
        />
      ) : (
        !notice &&
        !error && (
          <EmptyState icon={<UserSearch aria-hidden="true" />}>
            Look up one member at a time. Ask them for their phone number, the member code in their
            Current Guam app, or a pickup code.
          </EmptyState>
        )
      )}
    </section>
  );
}

function MemberDetail({
  actions,
  loaded,
  tab,
  onTab,
  onMore,
  moreBusy,
  moreError,
  onOpenPickup,
}: {
  actions: ReactNode;
  loaded: Loaded;
  tab: Tab;
  onTab: (tab: Tab) => void;
  onMore: (which: "ledger" | "redemptions") => void;
  moreBusy: "ledger" | "redemptions" | null;
  moreError: { which: "ledger" | "redemptions"; text: string } | null;
  onOpenPickup?: (code: string) => void;
}) {
  const { member } = loaded;
  return (
    <div className="space-y-4" data-testid="member-detail">
      <div className="rounded-xl border border-hairline bg-white p-4">
        <h2 className="break-all font-mono text-xl font-semibold text-neutral-900">
          {member.member_reference}
        </h2>
        <p className="mt-1 text-[15px] text-neutral-700">
          {[
            member.phone_masked ? `Phone ${member.phone_masked}` : null,
            memberSince(member.joined_at),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Badge
            tone={
              member.status === "active"
                ? "success"
                : member.status === "suspended"
                  ? "warning"
                  : "neutral"
            }
          >
            {member.status_label}
          </Badge>
          <span className="text-lg font-semibold text-neutral-900" data-testid="member-balance">
            {formatPoints(member.points_balance)} points
          </span>
        </div>
        {member.suspension && (
          <p className="mt-3 break-words text-[15px] text-neutral-800" data-testid="member-paused">
            Paused {guamTime(member.suspension.suspended_at)}
            {member.suspension.by ? ` by ${member.suspension.by}` : ""}: {member.suspension.reason}
          </p>
        )}
        <div className="mt-4 empty:hidden">{actions}</div>
      </div>

      <TabRow
        label="About this member"
        items={[
          { value: "points" as Tab, label: "Points" },
          { value: "history" as Tab, label: "History" },
          { value: "pickups" as Tab, label: "Pickups" },
          { value: "contact" as Tab, label: "Texts and email" },
        ]}
        value={tab}
        onSelect={onTab}
        panelClassName="space-y-3"
      >
        {tab === "points" ? (
          <PointsPanel member={member} />
        ) : tab === "contact" ? (
          <ContactPanel consent={member.consent} />
        ) : tab === "history" ? (
          <HistoryPanel
            rows={loaded.ledger}
            hasMore={Boolean(loaded.ledgerNext)}
            busy={moreBusy === "ledger"}
            error={moreError?.which === "ledger" ? moreError.text : null}
            onMore={() => onMore("ledger")}
          />
        ) : (
          <PickupsPanel
            rows={loaded.redemptions}
            hasMore={Boolean(loaded.redemptionsNext)}
            busy={moreBusy === "redemptions"}
            error={moreError?.which === "redemptions" ? moreError.text : null}
            onMore={() => onMore("redemptions")}
            onOpenPickup={onOpenPickup}
          />
        )}
      </TabRow>
    </div>
  );
}

function PointsPanel({ member }: { member: AdminMember }) {
  const lines: [string, string][] = [
    ["Points now", formatPoints(member.points_balance)],
    ["Earned from QR cards", signedPoints(member.points_earned)],
    ["Spent on prizes and drawings", signedPoints(-member.points_spent)],
    ["Given back (cancelled, missed or expired pickups)", signedPoints(member.points_returned)],
  ];
  if (member.points_adjusted !== 0) {
    lines.push(["Changed by Current Guam staff", signedPoints(member.points_adjusted)]);
  }
  return (
    <dl
      className="divide-y divide-neutral-200 rounded-xl border border-hairline bg-white"
      data-testid="member-points"
    >
      {lines.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="text-[15px] text-neutral-700">{label}</dt>
          <dd className="shrink-0 text-[15px] font-semibold tabular-nums text-neutral-900">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const CHANNEL_WORDS = { sms: "Marketing texts", email: "Marketing emails" } as const;

/** Slice N2: each channel's status and the consent record, read-only. */
function ContactPanel({ consent }: { consent: AdminMember["consent"] }) {
  if (!consent) return <EmptyState>Contact choices aren’t available for this member.</EmptyState>;
  return (
    <>
      <dl
        className="divide-y divide-neutral-200 rounded-xl border border-hairline bg-white"
        data-testid="member-consent"
      >
        {(["sms", "email"] as const).map((channel) => {
          const row = consent[channel];
          return (
            <div key={channel} className="flex items-center justify-between gap-4 px-4 py-3">
              <dt className="text-[15px] text-neutral-700">{CHANNEL_WORDS[channel]}</dt>
              <dd className="text-right text-[15px] font-semibold text-neutral-900">
                {row.status_label}
                {row.sendable && row.since ? (
                  <span className="block text-sm font-normal text-neutral-600">
                    Since {guamTime(row.since)}
                  </span>
                ) : null}
              </dd>
            </div>
          );
        })}
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="text-[15px] text-neutral-700">Email address</dt>
          <dd className="text-right text-[15px] font-semibold text-neutral-900">
            {consent.email_on_file
              ? consent.email_verified
                ? "On file, confirmed"
                : "On file, not confirmed yet"
              : "None"}
          </dd>
        </div>
      </dl>
      <p className="text-sm text-neutral-600">
        Only the member can turn these on, in the app. Each change is kept here for the record.
      </p>
      {consent.history.length === 0 ? (
        <EmptyState>No choices on record. They haven’t turned texts or emails on.</EmptyState>
      ) : (
        <ul
          className="divide-y divide-neutral-200 rounded-xl border border-hairline bg-white"
          data-testid="member-consent-history"
        >
          {consent.history.map((event) => (
            <li key={event.id} className="px-4 py-3">
              <p className="break-words text-[15px] text-neutral-900">
                {CHANNEL_WORDS[event.channel]} {event.action === "opt_in" ? "on" : "off"}
                {" · "}
                {event.source_label}
              </p>
              <p className="break-words text-sm text-neutral-600">
                {[
                  guamTime(event.occurred_at),
                  event.consent_text_version ? `Wording ${event.consent_text_version}` : null,
                  event.other_account ? "Earlier closed account, same contact" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function MoreButton({
  hasMore,
  busy,
  error,
  onMore,
}: {
  hasMore: boolean;
  busy: boolean;
  error: string | null;
  onMore: () => void;
}) {
  if (!hasMore) return null;
  return (
    <div className="space-y-2">
      <Button onClick={onMore} loading={busy} loadingLabel="Loading…" fullWidthOnMobile>
        Show more
      </Button>
      {error && <InlineStatus tone="error">{error}</InlineStatus>}
    </div>
  );
}

function HistoryPanel({
  rows,
  hasMore,
  busy,
  error,
  onMore,
}: {
  rows: AdminMemberLedgerRow[];
  hasMore: boolean;
  busy: boolean;
  error: string | null;
  onMore: () => void;
}) {
  if (rows.length === 0) {
    return <EmptyState>No points yet. Points show here once they scan a QR card.</EmptyState>;
  }
  return (
    <>
      <ul
        className="divide-y divide-neutral-200 rounded-xl border border-hairline bg-white"
        data-testid="member-history"
      >
        {rows.map((row) => (
          <li key={row.id} className="flex items-start gap-3 px-4 py-3">
            <span
              className={`w-16 shrink-0 text-right text-[15px] font-semibold tabular-nums ${
                row.points > 0 ? "text-emerald-800" : "text-neutral-900"
              }`}
            >
              {signedPoints(row.points)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-[15px] text-neutral-900">{row.description}</p>
              <p className="break-words text-sm text-neutral-600">
                {[
                  guamTime(row.created_at),
                  row.batch_label ? `Card batch: ${row.batch_label}` : null,
                  row.pickup_code,
                  row.adjustment?.by ? `By ${row.adjustment.by}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {row.adjustment?.note && (
                <p className="break-words text-sm text-neutral-700">Note: {row.adjustment.note}</p>
              )}
            </div>
          </li>
        ))}
      </ul>
      <MoreButton hasMore={hasMore} busy={busy} error={error} onMore={onMore} />
    </>
  );
}

function PickupsPanel({
  rows,
  hasMore,
  busy,
  error,
  onMore,
  onOpenPickup,
}: {
  rows: AdminMemberRedemption[];
  hasMore: boolean;
  busy: boolean;
  error: string | null;
  onMore: () => void;
  onOpenPickup?: (code: string) => void;
}) {
  if (rows.length === 0) {
    return <EmptyState>No pickups or drawing entries yet.</EmptyState>;
  }
  return (
    <>
      <ul
        className="divide-y divide-neutral-200 rounded-xl border border-hairline bg-white"
        data-testid="member-pickups"
      >
        {rows.map((r) => {
          const chip = statusChip(r.status);
          return (
            <li key={r.id} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="break-words text-[15px] font-semibold text-neutral-900">
                  {r.item_title}
                  {r.selected_size ? ` (${r.selected_size})` : ""}
                  {r.kind === "raffle_entry"
                    ? ` · ${r.entries} ${r.entries === 1 ? "drawing entry" : "drawing entries"}`
                    : ""}
                </span>
                <Badge tone={chip.tone}>{chip.label}</Badge>
              </div>
              <p className="text-sm text-neutral-700">
                <span className="font-mono">{r.confirmation_code}</span> ·{" "}
                {formatPoints(r.points_spent)} points
              </p>
              <ul className="space-y-0.5 text-sm text-neutral-600">
                {redemptionTimeline(r).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {onOpenPickup && (
                <Button
                  icon={<ExternalLink aria-hidden="true" />}
                  onClick={() => onOpenPickup(r.confirmation_code)}
                  aria-label={`Open pickup ${r.confirmation_code} in Pickups`}
                >
                  Open in Pickups
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <MoreButton hasMore={hasMore} busy={busy} error={error} onMore={onMore} />
    </>
  );
}
