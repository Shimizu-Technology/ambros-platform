// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminApiClient } from "../lib/api";
import { completeSegment, guamLocalToIso } from "../lib/campaigns";
import { createMessagesMock } from "../e2e-harness/messagesMock";
import { MessagesView } from "./MessagesView";
import { scrollLockCount, unlockScroll } from "../ui";

afterEach(() => {
  cleanup();
  while (scrollLockCount() > 0) unlockScroll();
});

function client(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
  return { ...createMessagesMock(), ...overrides } as unknown as AdminApiClient;
}

describe("MessagesView", () => {
  it("lists campaigns with their status and what happened", async () => {
    render(<MessagesView api={client()} />);
    const rows = await screen.findAllByTestId("campaign-row");
    expect(rows).toHaveLength(2);
    expect(rows[1]!.textContent).toContain("Sent: Summer sips");
    expect(rows[1]!.textContent).toContain("128 sent · 11 skipped · 1 didn't send");
    fireEvent.click(screen.getByRole("tab", { name: /Waiting for approval/ }));
    expect(screen.getAllByTestId("campaign-row")).toHaveLength(1);
  });

  it("writes a draft, counts who gets it, then sends it for approval", async () => {
    const api = client();
    const create = vi.spyOn(api, "createCampaign");
    const submit = vi.spyOn(api, "campaignAction");
    render(<MessagesView api={api} />);
    fireEvent.click(await screen.findByTestId("campaign-new"));

    fireEvent.change(screen.getByTestId("campaign-subject"), {
      target: { value: "Synthetic drop" },
    });
    fireEvent.change(screen.getByTestId("segment-kind"), { target: { value: "island" } });
    fireEvent.change(await screen.findByTestId("segment-island"), { target: { value: "1" } });
    expect(
      (await screen.findByTestId("segment-eligible", {}, { timeout: 2000 })).textContent,
    ).toContain("150 of 220 could get this email today.");
    expect(screen.getByTestId("segment-preview").textContent).toContain("CGR-•••••3XQ");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0]).toMatchObject({
      subject: "Synthetic drop",
      segment: { kind: "island", branch_id: 1 },
    });
    fireEvent.click(await screen.findByTestId("campaign-submit"));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith(expect.any(Number), "submit", undefined),
    );
    expect(await screen.findByText("Waiting for approval", { selector: "span" })).toBeTruthy();
  });

  it("requires a second approver even for an Owner when one is available", async () => {
    const base = createMessagesMock();
    const api = client({
      listCampaigns: async () => {
        const data = await base.listCampaigns();
        return {
          ...data,
          is_owner: true,
          can_self_approve: false,
          campaigns: data.campaigns.map((c) => ({ ...c, you_wrote_it: true })),
        };
      },
    });
    render(<MessagesView api={api} />);
    fireEvent.click(within((await screen.findAllByTestId("campaign-row"))[0]!).getByRole("button"));
    const approve = await screen.findByTestId("campaign-approve");
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("You worked on this email, so someone else approves it.")).toBeTruthy();
  });

  it("sends an approved email only after the person confirms", async () => {
    const api = client();
    const action = vi.spyOn(api, "campaignAction");
    render(<MessagesView api={api} />);
    fireEvent.click(within((await screen.findAllByTestId("campaign-row"))[0]!).getByRole("button"));
    fireEvent.click(await screen.findByTestId("campaign-approve"));
    fireEvent.click(await screen.findByTestId("campaign-send-now"));
    const dialog = await screen.findByRole("alertdialog");
    expect(action).not.toHaveBeenCalledWith(expect.any(Number), "send_now", undefined);
    fireEvent.click(within(dialog).getByRole("button", { name: "Send now" }));
    await waitFor(() =>
      expect(action).toHaveBeenCalledWith(expect.any(Number), "send_now", undefined),
    );
    expect((await screen.findByTestId("campaign-counts")).textContent).toContain("Still to send");
  });

  it("lets someone who can't change emails (an approver or viewer) still preview one", async () => {
    const base = createMessagesMock();
    const api = client({
      listCampaigns: async () => ({ ...(await base.listCampaigns()), can_manage: false }),
    });
    const preview = vi.spyOn(api, "previewCampaign");
    render(<MessagesView api={api} />);
    fireEvent.click(within((await screen.findAllByTestId("campaign-row"))[0]!).getByRole("button"));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Preview" }));
    await waitFor(() => expect(preview).toHaveBeenCalled());
    expect(await screen.findByTestId("campaign-preview")).toBeTruthy();
  });

  it("shows a sent email's report: delivered, opened, clicked, bounces, spam and why some were skipped", async () => {
    render(<MessagesView api={client()} />);
    fireEvent.click(within((await screen.findAllByTestId("campaign-row"))[1]!).getByRole("button"));
    const report = await screen.findByTestId("campaign-skipped");
    expect(report.textContent).toContain("10: Got another email from us too recently");
    const counts = screen.getByTestId("campaign-counts").textContent ?? "";
    expect(counts).toContain("Delivered126");
    expect(counts).toContain("Marked as spam0");
    expect(counts).toContain("Bounced2");
  });

  it("imports a list from a CSV file", async () => {
    const api = client();
    const importList = vi.spyOn(api, "importMemberList");
    render(<MessagesView api={api} />);
    fireEvent.click(await screen.findByRole("tab", { name: /Lists/ }));
    fireEvent.change(await screen.findByTestId("list-name"), {
      target: { value: "Synthetic booth" },
    });
    const file = new File(["email,consent_source\nsynthetic@example.test,Booth\n"], "list.csv", {
      type: "text/csv",
    });
    fireEvent.change(screen.getByTestId("list-file"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() =>
      expect(importList).toHaveBeenCalledWith(
        "Synthetic booth",
        expect.stringContaining("consent_source"),
      ),
    );
    expect(await screen.findByText(/Added 1 members to “Synthetic booth”/)).toBeTruthy();
  });
});

describe("campaign helpers", () => {
  it("only sends complete segments", () => {
    expect(completeSegment({ kind: "island" })).toBeNull();
    expect(completeSegment({ kind: "inactive", days: 0 })).toBeNull();
    expect(completeSegment({ kind: "inactive", days: 60, branch_id: 3 })).toEqual({
      kind: "inactive",
      days: 60,
    });
  });

  it("reads a scheduled time as Guam time", () => {
    expect(guamLocalToIso("2026-12-20T09:00")).toBe("2026-12-19T23:00:00.000Z");
    expect(guamLocalToIso("soon")).toBeNull();
  });
});
