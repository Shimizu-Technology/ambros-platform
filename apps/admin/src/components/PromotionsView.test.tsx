// @vitest-environment jsdom
import "../test/editorDom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { fillComplianceTemplate, naAlcoholConflicts } from "../lib/promotions";
import type { AdminPromotion, AdminPromotionBrand, AdminPromotionsResponse } from "../types/admin";
import { PromotionsView } from "./PromotionsView";
import { fakeGetPhotoPicker, pickerOption } from "../test/photoPicker";
import { scrollLockCount, unlockScroll } from "../ui";

afterEach(() => {
  cleanup();
  while (scrollLockCount() > 0) unlockScroll();
});

const lager: AdminPromotionBrand = {
  id: 1,
  name: "Synthetic Lager",
  slug: "synthetic-lager",
  category_slug: "beer",
  brand_family_id: "synthetic-lager-family",
};
const lagerZero: AdminPromotionBrand = {
  id: 2,
  name: "Synthetic Lager Zero",
  slug: "synthetic-lager-zero",
  category_slug: "non-alcoholic",
  brand_family_id: "synthetic-lager-family",
};
const light: AdminPromotionBrand = {
  id: 3,
  name: "Synthetic Light",
  slug: "synthetic-light",
  category_slug: "beer",
  brand_family_id: null,
};

const template = {
  version: "2026-12-v1",
  placeholders: ["title", "brands", "starts_on", "ends_on", "mailing_address"],
  mailing_address_placeholder: "[Mailing address to be confirmed by Ambros before launch]",
  official_rules_markdown:
    "**NO PURCHASE NECESSARY.** {{title}} runs {{starts_on}} to {{ends_on}}. Sponsor: Ambros Inc., with {{brands}}.",
  sase_amoe_instructions: "Mail a card to {{mailing_address}} by {{ends_on}} with a SASE.",
};

const promotion: AdminPromotion = {
  id: 9,
  slug: "synthetic-watch-party",
  title: "Synthetic Watch Party",
  summary: "Scan to enter the live drawing.",
  kicker: "Synthetic Lager × Synthetic Light",
  timezone: "Pacific/Guam",
  starts_at: "2026-12-01T00:00:00Z",
  ends_at: "2027-01-01T00:00:00Z",
  status: "live",
  hero_media_id: null,
  hero_media: null,
  official_rules_markdown: "Rules",
  sase_amoe_instructions: "SASE",
  og_image_approved: false,
  og: {
    title: "Synthetic Watch Party · Current Guam",
    description: "21+ · Enjoy responsibly.",
    image_url: null,
    image_alt: "Current Guam. 21+ · Enjoy responsibly.",
    default_card: true,
  },
  is_raffle_demo: false,
  active: true,
  is_sample: false,
  brand_ids: [1, 3],
  brands: [lager, light],
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

function listResponse(canManage = true): AdminPromotionsResponse {
  return {
    promotions: [promotion],
    eligible_brands: [lager, lagerZero, light],
    hero_media_options: [],
    compliance_template: template,
    can_manage: canManage,
  };
}

function makeApi(overrides: Partial<AdminApiClient> = {}, canManage = true) {
  return {
    listPromotions: vi.fn().mockResolvedValue(listResponse(canManage)),
    createPromotion: vi.fn().mockResolvedValue({
      promotion: { ...promotion, id: 10, title: "Synthetic Flyaway" },
    }),
    updatePromotion: vi.fn().mockResolvedValue({ promotion }),
    deletePromotion: vi.fn().mockResolvedValue({ deleted: true, id: 9 }),
    ...overrides,
  } as unknown as AdminApiClient;
}

describe("PromotionsView", () => {
  it("publishes a multi-brand promotion from the compliance template", async () => {
    const api = makeApi();
    render(<PromotionsView api={api} canManage />);
    await screen.findByText("Synthetic Watch Party");

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Synthetic Flyaway" } });
    expect((screen.getByLabelText("Link name") as HTMLInputElement).value).toBe(
      "synthetic-flyaway",
    );
    fireEvent.change(screen.getByLabelText("One line for the Drop tab"), {
      target: { value: "Scan to enter." },
    });
    const brands = screen.getByRole("group", { name: "Brands" });
    fireEvent.click(within(brands).getByLabelText("Synthetic Lager"));
    fireEvent.click(within(brands).getByLabelText("Synthetic Light"));
    fireEvent.click(screen.getByRole("button", { name: /compliance template/ }));

    // The rules show as formatted text (bold, not asterisks).
    const rules = await screen.findByRole("textbox", { name: "Official rules" });
    await waitFor(() => expect(rules.textContent).toContain("Synthetic Flyaway runs"));
    expect(rules.textContent).toContain("with Synthetic Lager, Synthetic Light");
    expect(rules.textContent).not.toMatch(/\{\{|\*\*/);
    expect(rules.querySelector("strong")?.textContent).toBe("NO PURCHASE NECESSARY.");
    expect(
      screen.getByRole("textbox", { name: "Free mail-in entry (no purchase needed)" }).textContent,
    ).toContain("[Mailing address to be confirmed by Ambros before launch]");

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(api.createPromotion).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(api.createPromotion).mock.calls[0]![0];
    expect(payload).toMatchObject({
      slug: "synthetic-flyaway",
      title: "Synthetic Flyaway",
      brand_ids: [1, 3],
      active: true,
      og_image_approved: false,
      timezone: "Pacific/Guam",
    });
    // Filled in but not retyped: the template's text is saved exactly as filled.
    expect(payload.official_rules_markdown).toMatch(
      /^\*\*NO PURCHASE NECESSARY\.\*\* Synthetic Flyaway runs .+ Sponsor: Ambros Inc\., with Synthetic Lager, Synthetic Light\.$/,
    );
    expect(payload.sase_amoe_instructions).toContain(
      "[Mailing address to be confirmed by Ambros before launch]",
    );
    expect(await screen.findByTestId("promotion-saved")).toBeTruthy();
  });

  it("warns before saving when an NA line is paired with its alcohol variant, and shows the API refusal", async () => {
    const api = makeApi({
      createPromotion: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message: "Brand ids cannot pair a non-alcoholic line with its alcohol variant",
        }),
      ),
    });
    render(<PromotionsView api={api} canManage />);
    await screen.findByText("Synthetic Watch Party");
    const brands = screen.getByRole("group", { name: "Brands" });
    fireEvent.click(within(brands).getByLabelText("Synthetic Lager"));
    fireEvent.click(within(brands).getByLabelText("Synthetic Lager Zero"));
    expect(screen.getByTestId("na-alcohol-warning").textContent).toContain(
      "Synthetic Lager Zero and Synthetic Lager",
    );

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Pair" } });
    fireEvent.submit(screen.getByRole("form", { name: "New promotion" }));
    expect(await screen.findByText(/alcohol variant$/)).toBeTruthy();
  });

  it("hides every write control from view-only staff", async () => {
    const api = makeApi({}, false);
    render(<PromotionsView api={api} canManage={false} />);
    await screen.findByText("Synthetic Watch Party");
    expect(screen.getByTestId("promotions-view-only")).toBeTruthy();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button", { name: /Publish|Edit|Delete/ })).toBeNull();
  });

  it("says how many people asked to be told when it starts, and how many were told", async () => {
    const api = makeApi({
      listPromotions: vi.fn().mockResolvedValue({
        ...listResponse(),
        promotions: [{ ...promotion, notify_me: { waiting: 3, told: 0, emailed: 0 } }],
      }),
    });
    const { unmount } = render(<PromotionsView api={api} canManage />);
    expect((await screen.findByTestId(`promotion-notify-me-${promotion.id}`)).textContent).toBe(
      "3 people asked to be told when it starts",
    );
    unmount();

    const told = makeApi({
      listPromotions: vi.fn().mockResolvedValue({
        ...listResponse(),
        promotions: [{ ...promotion, notify_me: { waiting: 0, told: 1, emailed: 1 } }],
      }),
    });
    render(<PromotionsView api={told} canManage />);
    expect((await screen.findByTestId(`promotion-notify-me-${promotion.id}`)).textContent).toBe(
      "Told 1 person so far (1 also by email)",
    );
  });

  it("edits and deletes with an inline confirmation", async () => {
    const api = makeApi();
    render(<PromotionsView api={api} canManage />);
    await screen.findByText("Synthetic Watch Party");

    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Watch Party" }));
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe(
      "Synthetic Watch Party",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updatePromotion).toHaveBeenCalledWith(
        9,
        expect.objectContaining({ brand_ids: [1, 3] }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete Synthetic Watch Party" }));
    expect(api.deletePromotion).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete promotion" }));
    await waitFor(() => expect(api.deletePromotion).toHaveBeenCalledWith(9));
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const retired: AdminPromotionBrand = {
  id: 4,
  name: "Synthetic Retired",
  slug: "synthetic-retired",
  category_slug: "beer",
  brand_family_id: null,
};

const second: AdminPromotion = {
  ...promotion,
  id: 11,
  slug: "synthetic-spin-night",
  title: "Synthetic Spin Night",
  brand_ids: [3],
  brands: [light],
};

describe("PromotionsView review fixes", () => {
  it("keeps a since-deactivated brand visible while selected so it can be removed, never offering it to add", async () => {
    const withRetired = { ...promotion, brand_ids: [1, 4], brands: [lager, retired] };
    const api = makeApi({
      listPromotions: vi.fn().mockResolvedValue({ ...listResponse(), promotions: [withRetired] }),
    });
    render(<PromotionsView api={api} canManage />);
    await screen.findByText("Synthetic Watch Party");
    const brands = screen.getByRole("group", { name: "Brands" });
    expect(within(brands).queryByLabelText(/Synthetic Retired/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Watch Party" }));
    const box = within(brands).getByLabelText(/Synthetic Retired \(inactive/) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(within(brands).queryByLabelText(/Synthetic Retired/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updatePromotion).toHaveBeenCalledWith(
        9,
        expect.objectContaining({ brand_ids: [1] }),
      ),
    );
  });

  it("a save that finishes after another promotion was opened leaves that editor alone", async () => {
    const pending = deferred<{ promotion: AdminPromotion }>();
    const api = makeApi({
      listPromotions: vi
        .fn()
        .mockResolvedValue({ ...listResponse(), promotions: [promotion, second] }),
      updatePromotion: vi.fn().mockReturnValue(pending.promise),
    });
    render(<PromotionsView api={api} canManage />);
    await screen.findByText("Synthetic Spin Night");

    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Watch Party" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updatePromotion).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Spin Night" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Spin Night, edited" } });

    await act(async () => {
      pending.resolve({ promotion });
    });
    expect(screen.getByRole("form", { name: "Edit promotion" })).toBeTruthy();
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Spin Night, edited");
  });

  it("a delete that finishes after another promotion was opened leaves that editor alone", async () => {
    const pending = deferred<{ deleted: boolean; id: number }>();
    const api = makeApi({
      listPromotions: vi
        .fn()
        .mockResolvedValue({ ...listResponse(), promotions: [promotion, second] }),
      deletePromotion: vi.fn().mockReturnValue(pending.promise),
    });
    render(<PromotionsView api={api} canManage />);
    await screen.findByText("Synthetic Spin Night");

    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Watch Party" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Synthetic Watch Party" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete promotion" }));
    await waitFor(() => expect(api.deletePromotion).toHaveBeenCalledWith(9));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Spin Night" }));

    await act(async () => {
      pending.resolve({ deleted: true, id: 9 });
    });
    expect(screen.getByRole("form", { name: "Edit promotion" })).toBeTruthy();
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Synthetic Spin Night");
  });

  it("clears the share-image approval whenever the hero photo changes", async () => {
    const getPhotoPicker = fakeGetPhotoPicker([
      pickerOption(21, { alt_text: "Synthetic hero 21" }),
      pickerOption(22, { alt_text: "Synthetic hero 22" }),
    ]);
    const api = makeApi({ getPhotoPicker });
    render(<PromotionsView api={api} canManage />);
    await screen.findByText("Synthetic Watch Party");
    const approved = () =>
      (screen.getByLabelText("Approved as the share image") as HTMLInputElement).checked;
    const choose = async (alt: string) => {
      fireEvent.click(
        within(screen.getByTestId("promotion-hero")).getByRole("button", {
          name: /Choose photo|Change photo/,
        }),
      );
      const dialog = await screen.findByTestId("photo-picker-dialog");
      const grid = await within(dialog).findByTestId("photo-picker-grid");
      fireEvent.click(within(grid).getByRole("button", { name: new RegExp(alt) }));
      await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    };

    await choose("Synthetic hero 21");
    expect(getPhotoPicker).toHaveBeenCalledWith(
      expect.objectContaining({ slot: "promotion_hero" }),
    );
    fireEvent.click(screen.getByLabelText("Approved as the share image"));
    expect(approved()).toBe(true);
    await choose("Synthetic hero 22");
    expect(approved()).toBe(false);

    fireEvent.click(screen.getByLabelText("Approved as the share image"));
    await choose("Synthetic hero 21");
    expect(approved()).toBe(false);
  });
});

describe("promotion helpers", () => {
  it("finds NA/alcohol pairs by brand family only", () => {
    expect(naAlcoholConflicts([lager, lagerZero]).map((f) => f.map((b) => b.id))).toEqual([[2, 1]]);
    expect(naAlcoholConflicts([lagerZero, light])).toEqual([]);
    expect(naAlcoholConflicts([lager, light])).toEqual([]);
  });

  it("keeps unknown placeholders visible", () => {
    const filled = fillComplianceTemplate(template, {
      title: "",
      brandNames: [],
      startsAt: null,
      endsAt: "2027-01-01T00:00:00Z",
    });
    expect(filled.official_rules_markdown).toContain("{{title}}");
    expect(filled.official_rules_markdown).toContain("{{brands}}");
    expect(filled.official_rules_markdown).toContain("January 1, 2027");
  });
});
