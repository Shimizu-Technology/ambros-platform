import { useCallback, useEffect, useState, type FormEvent } from "react";
import { FileUp, Mail, Plus, Trash2 } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import { STATUS_TONE, campaignSummary } from "../lib/campaigns";
import type {
  AdminCampaign,
  AdminCampaignOptions,
  AdminCampaignsResponse,
  AdminMemberList,
  AdminMemberListsResponse,
} from "../types/admin";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  InlineStatus,
  ListRow,
  Section,
  TabRow,
  TextInput,
  Toast,
  friendlyApiError,
} from "../ui";
import { CampaignEditor } from "./CampaignEditor";
import { ScreenHeader } from "./ScreenHeader";

type Tab = "emails" | "approval" | "lists";
const MAX_FILE_BYTES = 1_000_000;

/**
 * Member emails (slice N4): the campaign list, the approval queue and imported lists. Opening a
 * campaign (or "New email") shows the editor in place of the list.
 */
export function MessagesView({ api }: { api: AdminApiClient }) {
  const [data, setData] = useState<AdminCampaignsResponse | null>(null);
  const [options, setOptions] = useState<AdminCampaignOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("emails");
  const [open, setOpen] = useState<AdminCampaign | "new" | null>(null);

  const load = useCallback(async () => {
    try {
      const [campaigns, opts] = await Promise.all([api.listCampaigns(), api.campaignOptions()]);
      setData(campaigns);
      setOptions(opts);
      setError(null);
    } catch (err) {
      setError(friendlyApiError(err, "We couldn't load member emails. Try again."));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const onChanged = useCallback((campaign: AdminCampaign | null) => {
    if (!campaign) return;
    setData((current) =>
      current
        ? {
            ...current,
            campaigns: current.campaigns.some((c) => c.id === campaign.id)
              ? current.campaigns.map((c) => (c.id === campaign.id ? campaign : c))
              : [campaign, ...current.campaigns],
          }
        : current,
    );
  }, []);

  if (open && data) {
    return (
      <div className="space-y-6">
        <ScreenHeader section="messages" />
        <CampaignEditor
          key={open === "new" ? "new" : open.id}
          api={api}
          campaign={open === "new" ? null : open}
          perms={data}
          options={options}
          onClose={() => {
            setOpen(null);
            void load();
          }}
          onChanged={onChanged}
        />
      </div>
    );
  }

  const waiting = data?.campaigns.filter((c) => c.status === "awaiting_approval") ?? [];
  const rows = tab === "approval" ? waiting : (data?.campaigns ?? []);

  return (
    <div className="space-y-6">
      <ScreenHeader
        section="messages"
        actions={
          data?.can_manage ? (
            <Button
              variant="primary"
              icon={<Plus aria-hidden />}
              onClick={() => setOpen("new")}
              data-testid="campaign-new"
            >
              New email
            </Button>
          ) : undefined
        }
      />
      {error && (
        <InlineStatus tone="error" action={<Button onClick={() => void load()}>Try again</Button>}>
          {error}
        </InlineStatus>
      )}
      {data && (
        <TabRow<Tab>
          label="Member emails"
          value={tab}
          onSelect={setTab}
          panelClassName="space-y-3"
          items={[
            { value: "emails", label: "Emails", meta: data.campaigns.length },
            { value: "approval", label: "Waiting for approval", meta: waiting.length },
            { value: "lists", label: "Lists" },
          ]}
        >
          {tab === "lists" ? (
            <MemberListsPanel api={api} onListsChanged={() => void load()} />
          ) : rows.length === 0 ? (
            <EmptyState icon={<Mail />}>
              {tab === "approval"
                ? "Nothing is waiting for approval."
                : "No member emails yet. Write one with New email."}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-hairline rounded-xl border border-hairline bg-white">
              {rows.map((campaign) => (
                <ListRow
                  key={campaign.id}
                  title={campaign.subject}
                  badges={
                    <Badge tone={STATUS_TONE[campaign.status]}>{campaign.status_words}</Badge>
                  }
                  meta={
                    <>
                      <span className="block">{campaign.segment_words}</span>
                      <span className="block">{campaignSummary(campaign)}</span>
                    </>
                  }
                  onOpen={() => setOpen(campaign)}
                  openLabel={`Open the email “${campaign.subject}”`}
                  data-testid="campaign-row"
                />
              ))}
            </ul>
          )}
        </TabRow>
      )}
    </div>
  );
}

/**
 * Lists imported from a CSV. Only Rewards members are kept (matched by email or phone); the file
 * itself, and every phone number and email in it, isn't stored.
 */
function MemberListsPanel({
  api,
  onListsChanged,
}: {
  api: AdminApiClient;
  onListsChanged: () => void;
}) {
  const [data, setData] = useState<AdminMemberListsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  // A new key empties the file input after an import (it keeps showing the old name otherwise).
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<AdminMemberList | null>(null);
  const [toast, setToast] = useState<{ message: string; nonce: number } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.listMemberLists());
      setError(null);
    } catch (err) {
      setError(friendlyApiError(err, "We couldn't load the lists. Try again."));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError("That file is too big. Keep it under 1 MB.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { list } = await api.importMemberList(name.trim(), await file.text());
      const refused = list.refused.reduce((sum, row) => sum + row.count, 0);
      setToast({
        message: `Added ${list.matched_count} members to “${list.name}”.${refused ? ` ${refused} rows weren't added.` : ""}`,
        nonce: Date.now(),
      });
      setName("");
      setFile(null);
      setFileKey((key) => key + 1);
      await load();
      onListsChanged();
    } catch (err) {
      setError(friendlyApiError(err, "We couldn't import that file. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="member-lists">
      {error && <InlineStatus tone="error">{error}</InlineStatus>}
      {data?.can_manage && (
        <Section
          title="Import a list"
          description={`A CSV file with a header row: email and/or phone, and consent_source (where they said yes). Up to ${data.max_rows.toLocaleString()} rows. Only Rewards members are added; we don't keep the file.`}
        >
          <form className="space-y-3" onSubmit={(event) => void submit(event)}>
            <Field label="List name">
              <TextInput
                value={name}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
                data-testid="list-name"
              />
            </Field>
            <Field label="CSV file">
              <input
                key={fileKey}
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="block min-h-11 w-full text-[15px]"
                data-testid="list-file"
              />
            </Field>
            <Button
              type="submit"
              variant="primary"
              icon={<FileUp aria-hidden />}
              disabled={!file || name.trim() === ""}
              disabledReason="Name the list and choose a file."
              loading={busy}
              loadingLabel="Importing…"
            >
              Import
            </Button>
          </form>
        </Section>
      )}
      {data && data.lists.length === 0 ? (
        <EmptyState icon={<FileUp />}>No lists yet.</EmptyState>
      ) : (
        <ul className="divide-y divide-hairline rounded-xl border border-hairline bg-white">
          {data?.lists.map((list) => (
            <ListRow
              key={list.id}
              title={list.name}
              meta={
                <>
                  {list.matched_count} members from {list.rows_total} rows
                  {list.refused.length > 0 &&
                    ` · not added: ${list.refused.map((r) => `${r.count} ${r.words.toLowerCase()}`).join(", ")}`}
                </>
              }
              actions={
                data.can_manage ? (
                  <Button
                    variant="quiet"
                    icon={<Trash2 aria-hidden />}
                    onClick={() => setRemoving(list)}
                    aria-label={`Remove the list ${list.name}`}
                  >
                    Remove
                  </Button>
                ) : undefined
              }
            />
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Remove the list “${removing?.name ?? ""}”?`}
        message="The members stay members. Only this list goes."
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const list = removing;
          setRemoving(null);
          if (!list) return;
          api
            .deleteMemberList(list.id)
            .then(() => {
              void load();
              onListsChanged();
            })
            .catch((err: unknown) =>
              setError(friendlyApiError(err, "We couldn't remove that list.")),
            );
        }}
      />
      <Toast
        message={toast?.message ?? null}
        nonce={toast?.nonce}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
