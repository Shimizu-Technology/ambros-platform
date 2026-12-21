// @vitest-environment jsdom
import "../test/editorDom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LegalPagesView } from "./LegalPagesView";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminLegalSettings } from "../types/admin";

const SETTINGS: AdminLegalSettings = {
  id: 1,
  age_gate_copy_version: 3,
  age_gate_last_asked_at: "2026-12-02T03:00:00Z",
  responsible_drinking_notice: "21+ · Enjoy responsibly",
  terms_markdown: "# Terms of Use\n\nSynthetic terms with **bold** words.",
  privacy_markdown: "# Privacy Policy\n\n## Cookies\n\nSynthetic privacy text.",
  applicant_privacy_notice: "Synthetic applicant notice.",
  applicant_notice_version: "2026-12-v2",
  current_terms_markdown: "# Points\n\nSynthetic Current Guam terms.",
  current_privacy_markdown: "# What we collect\n\nSynthetic Current Guam privacy.",
  current_official_rules_markdown: "# Free entry by mail\n\nSynthetic rules.",
  terms_updated_at: "2026-12-03T03:00:00Z",
  privacy_updated_at: "2026-12-04T03:00:00Z",
  applicant_privacy_notice_updated_at: "2026-12-05T03:00:00Z",
  current_terms_updated_at: "2026-12-11T03:00:00Z",
  current_privacy_updated_at: "2026-12-11T03:00:00Z",
  current_official_rules_updated_at: null,
  updated_by_staff_user_id: 1,
  created_at: "2026-12-08T00:00:00Z",
  updated_at: "2026-12-08T00:00:00Z",
};

function mockApi(overrides: Partial<AdminApiClient> = {}) {
  return {
    getSiteSettings: vi.fn().mockResolvedValue({ site_settings: SETTINGS }),
    updateSiteSettings: vi.fn().mockImplementation(async (payload) => ({
      site_settings: {
        ...SETTINGS,
        ...payload,
        ...(payload.age_gate_copy_version
          ? { age_gate_last_asked_at: "2026-12-10T05:00:00Z" }
          : {}),
      },
    })),
    ...overrides,
  } as unknown as AdminApiClient;
}

afterEach(() => cleanup());

describe("LegalPagesView", () => {
  it("shows formatted text in editors and never the stored symbols or the word markdown", async () => {
    render(<LegalPagesView api={mockApi()} />);
    const terms = await screen.findByRole("textbox", { name: "Terms of use text" });
    expect(terms.querySelector("h1")?.textContent).toBe("Terms of Use");
    expect(terms.querySelector("strong")?.textContent).toBe("bold");
    const privacy = screen.getByRole("textbox", { name: "Privacy policy text" });
    expect(privacy.querySelector("h2")?.textContent).toBe("Cookies");
    expect(screen.getByRole("textbox", { name: "Applicant privacy notice text" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/markdown|#|\*\*/i);
    // The copy version is not a number box any more.
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(document.body.textContent).not.toMatch(/copy version/i);
  });

  it("saves the page fields of both sites only, never the age check", async () => {
    const api = mockApi();
    render(<LegalPagesView api={api} />);
    await screen.findByRole("textbox", { name: "Terms of use text" });
    fireEvent.change(screen.getByLabelText("Notice"), { target: { value: "21+ · Updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save legal pages" }));
    await waitFor(() => expect(api.updateSiteSettings).toHaveBeenCalledTimes(1));
    const payload = (api.updateSiteSettings as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(Object.keys(payload).sort()).toEqual([
      "applicant_privacy_notice",
      "current_official_rules_markdown",
      "current_privacy_markdown",
      "current_terms_markdown",
      "privacy_markdown",
      "responsible_drinking_notice",
      "terms_markdown",
    ]);
    expect(payload.current_terms_markdown).toBe(SETTINGS.current_terms_markdown);
    // Opening the editors changed nothing: the stored text goes back exactly as it came.
    expect(payload.terms_markdown).toBe(SETTINGS.terms_markdown);
    expect(payload.privacy_markdown).toBe(SETTINGS.privacy_markdown);
    expect(payload.responsible_drinking_notice).toBe("21+ · Updated");
    expect(await screen.findByText("Legal pages saved. They're on the website now.")).toBeTruthy();
  });

  it("shows Current Guam's pages with their Last updated dates and the applicant notice version", async () => {
    render(<LegalPagesView api={mockApi()} />);
    const terms = await screen.findByRole("textbox", { name: "Current Guam Terms text" });
    expect(terms.querySelector("h1")?.textContent).toBe("Points");
    expect(screen.getByRole("textbox", { name: "Current Guam Privacy text" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Official rules text" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Ambros website" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Current Guam" })).toBeTruthy();
    // Guam dates: 03:00 UTC is 1 PM the same day in Guam.
    expect(screen.getByTestId("legal-terms-updated").textContent).toBe("Last updated Dec 3, 2026.");
    expect(screen.getByTestId("legal-current-terms-updated").textContent).toBe(
      "Last updated Dec 11, 2026.",
    );
    expect(screen.getByTestId("legal-current-rules-updated").textContent).toBe(
      "Not changed here yet.",
    );
    expect(screen.getByTestId("legal-applicant-version").textContent).toContain(
      "This is version 2026-12-v2.",
    );
  });

  it("asks before asking visitors to confirm their age again, then bumps the version only", async () => {
    const api = mockApi();
    render(<LegalPagesView api={api} />);
    expect(await screen.findByText("Last asked on Dec 2, 2026.")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Ask visitors to confirm their age again" }),
    );
    let dialog = await screen.findByRole("alertdialog", {
      name: "Ask visitors to confirm their age again?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(api.updateSiteSettings).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Ask visitors to confirm their age again" }),
    );
    dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Ask again" }));
    await waitFor(() =>
      expect(api.updateSiteSettings).toHaveBeenCalledWith({ age_gate_copy_version: 4 }),
    );
    expect(await screen.findByText("Last asked on Dec 10, 2026.")).toBeTruthy();
  });

  it("shows the API's plain refusal when pasted code reaches the server", async () => {
    const api = mockApi({
      updateSiteSettings: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message:
            "Terms of use has formatting pasted as code (text between < and >). Use the formatting buttons instead.",
        }),
      ),
    });
    render(<LegalPagesView api={api} />);
    await screen.findByRole("textbox", { name: "Terms of use text" });
    fireEvent.click(screen.getByRole("button", { name: "Save legal pages" }));
    expect(await screen.findByText(/Terms of use has formatting pasted as code/)).toBeTruthy();
  });

  it("adding a link never saves the page (the link box is its own form)", async () => {
    const api = mockApi();
    render(<LegalPagesView api={api} />);
    await screen.findByRole("textbox", { name: "Terms of use text" });
    const toolbar = screen.getByRole("toolbar", { name: "Terms of use text formatting" });
    fireEvent.click(within(toolbar).getByRole("button", { name: "Link" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a link" });
    fireEvent.change(within(dialog).getByLabelText("Web address"), {
      target: { value: "ambros.com" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add link" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.updateSiteSettings).not.toHaveBeenCalled();
  });

  it("is read-only for view-level access", async () => {
    render(<LegalPagesView api={mockApi()} canEdit={false} />);
    const terms = await screen.findByRole("textbox", { name: "Terms of use text" });
    expect(terms.getAttribute("contenteditable")).toBe("false");
    expect(screen.queryByRole("button", { name: "Save legal pages" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ask visitors to confirm their age again" }),
    ).toBeNull();
    expect(screen.getByText("You can read these pages but not change them.")).toBeTruthy();
  });

  it("edits the equal opportunity statement and the accommodation contact, which may be left empty (LC-18)", async () => {
    const withEeo = {
      ...SETTINGS,
      eeo_statement: "Synthetic equal opportunity words.",
      accommodation_contact: null,
      accommodation_contact_line: "Call Ambros Inc. at (671) 000-0100 and ask for Human Resources.",
    };
    const api = mockApi({ getSiteSettings: vi.fn().mockResolvedValue({ site_settings: withEeo }) });
    render(<LegalPagesView api={api} />);
    const statement = await screen.findByRole("textbox", { name: "Statement" });
    expect((statement as HTMLTextAreaElement).value).toBe("Synthetic equal opportunity words.");
    expect(document.body.textContent).toContain(
      "Leave it empty to show: Call Ambros Inc. at (671) 000-0100 and ask for Human Resources.",
    );
    fireEvent.change(statement, { target: { value: "  New equal opportunity words.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save legal pages" }));
    await waitFor(() => expect(api.updateSiteSettings).toHaveBeenCalledTimes(1));
    const payload = (api.updateSiteSettings as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(payload).toMatchObject({
      eeo_statement: "New equal opportunity words.",
      accommodation_contact: null,
    });
  });

  it("hides the equal opportunity fields when the server doesn't have them, and marks the statement required when it does", async () => {
    render(<LegalPagesView api={mockApi()} />);
    await screen.findByRole("textbox", { name: "Terms of use text" });
    expect(screen.queryByRole("textbox", { name: "Statement" })).toBeNull();
    cleanup();

    const withEeo = { ...SETTINGS, eeo_statement: "Synthetic words.", accommodation_contact: null };
    render(
      <LegalPagesView
        api={mockApi({ getSiteSettings: vi.fn().mockResolvedValue({ site_settings: withEeo }) })}
      />,
    );
    const statement = await screen.findByRole("textbox", { name: "Statement" });
    expect(statement.getAttribute("aria-required")).toBe("true");
    expect((statement as HTMLTextAreaElement).required).toBe(true);
    const contact = screen.getByRole("textbox", { name: "How to ask for an accommodation" });
    expect((contact as HTMLInputElement).required).toBe(false);
  });

  it("edits Current Guam's member support contact, which falls back to the public inbox when empty", async () => {
    const withSupport = {
      ...SETTINGS,
      current_support_email: null,
      current_support_phone: null,
      current_support_label: null,
      member_support: { email: "info@example.test", phone: null, label: null },
    };
    const api = mockApi({
      getSiteSettings: vi.fn().mockResolvedValue({ site_settings: withSupport }),
    });
    render(<LegalPagesView api={api} />);
    const email = await screen.findByRole("textbox", { name: "Email" });
    expect(document.body.textContent).toContain(
      "Leave it empty to show the island's public inbox (info@example.test).",
    );
    fireEvent.change(email, { target: { value: " help@example.test " } });
    fireEvent.change(screen.getByRole("textbox", { name: "Phone (optional)" }), {
      target: { value: "671-000-0100" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save legal pages" }));
    await waitFor(() => expect(api.updateSiteSettings).toHaveBeenCalledTimes(1));
    const payload = (api.updateSiteSettings as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(payload).toMatchObject({
      current_support_email: "help@example.test",
      current_support_phone: "671-000-0100",
      current_support_label: null,
    });
  });

  it("hides the member support fields when the server doesn't have them", async () => {
    const api = mockApi();
    render(<LegalPagesView api={api} />);
    await screen.findByRole("textbox", { name: "Terms of use text" });
    expect(screen.queryByTestId("legal-support-email")).toBeNull();
    fireEvent.change(screen.getByLabelText("Notice"), { target: { value: "21+ · Updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save legal pages" }));
    await waitFor(() => expect(api.updateSiteSettings).toHaveBeenCalledTimes(1));
    const payload = (api.updateSiteSettings as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(payload).not.toHaveProperty("current_support_email");
  });
});
