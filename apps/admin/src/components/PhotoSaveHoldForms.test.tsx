// @vitest-environment jsdom
import "../test/editorDom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminApiClient } from "../lib/api";
import { PHOTO_SAVE_HOLD_TEXT, type PhotoHoldReason } from "../lib/photoSaveHold";
import type { AdminSiteSettings } from "../types/admin";
import { scrollLockCount, unlockScroll } from "../ui";

/**
 * Each form's photo fields are wired to its Save (slice M-Q1): here every PhotoPicker is a stand-in
 * that reports itself busy ("uploading") as soon as it's on screen, with a button to finish.
 */
vi.mock("./PhotoPicker", () => ({
  PhotoPicker: ({
    testId = "photo-picker",
    onCheckingChange,
  }: {
    testId?: string;
    onCheckingChange?: (busy: boolean, reason?: PhotoHoldReason) => void;
  }) => {
    useEffect(() => {
      onCheckingChange?.(true, "uploading");
      // Reported once, on screen.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
      <button type="button" data-testid={testId} onClick={() => onCheckingChange?.(false)}>
        Finish {testId}
      </button>
    );
  },
  PhotoPickerDialog: () => null,
}));

const { HistoryMilestonesView } = await import("./HistoryMilestonesView");
const { RewardItemsPanel } = await import("./RewardItemsPanel");
const { SiteSettingsView } = await import("./SiteSettingsView");

afterEach(() => {
  cleanup();
  while (scrollLockCount() > 0) unlockScroll();
});

const HOMEPAGE = {
  id: 1,
  hero_eyebrow: "Synthetic eyebrow",
  hero_headline: "Synthetic headline",
  hero_subheadline: "Synthetic subheadline",
  hero_then_label: "Then",
  hero_now_label: "Now",
  hero_then_media_id: null,
  hero_now_media_id: null,
  brands_door_media_id: null,
  team_media_id: null,
  hero_mosaic_target_media_id: null,
  hero_mosaic_target_media: null,
  hero_mosaic_tiles: [],
  responsible_drinking_notice: "21+",
  current_guam_bridge_copy: "Bridge",
  footer_greeting: "Håfa adai.",
  created_at: "2026-12-08T00:00:00Z",
  updated_at: "2026-12-08T00:00:00Z",
} as unknown as AdminSiteSettings;

/** Each form: how to show it, its photo fields, and its Save button. */
const FORMS: {
  name: string;
  show: () => Promise<HTMLElement>;
  fields: string[];
  save: RegExp;
}[] = [
  {
    name: "History milestone",
    show: async () => {
      const api = {
        listHistoryMilestones: vi.fn().mockResolvedValue({ history_milestones: [] }),
      } as unknown as AdminApiClient;
      render(<HistoryMilestonesView api={api} />);
      fireEvent.click(await screen.findByRole("button", { name: /Add Milestone/ }));
      return screen.getByTestId("create-milestone-form");
    },
    fields: ["history-main-photo", "history-small-photo"],
    save: /Create Milestone/,
  },
  {
    name: "Rewards item",
    show: async () => {
      const api = {
        listRewardItems: vi.fn().mockResolvedValue({
          reward_items: [],
          eligible_brands: [],
          categories: [],
          raffle_notice: "",
          low_stock_at: 5,
          description_max: 300,
          prize_attestation_text: "",
          prize_check_required: false,
          can_manage: true,
        }),
        listPickupStores: vi.fn().mockResolvedValue({ pickup_stores: [], can_manage: true }),
        listRewardRedemptions: vi
          .fn()
          .mockResolvedValue({ reward_redemptions: [], can_manage: true }),
      } as unknown as AdminApiClient;
      render(<RewardItemsPanel api={api} canManage />);
      fireEvent.click(await screen.findByRole("button", { name: "Add merch item" }));
      return screen.findByTestId("reward-item-editor");
    },
    fields: ["reward-item-photo"],
    save: /Save item/,
  },
  {
    name: "Homepage",
    show: async () => {
      const api = {
        getHomepage: vi.fn().mockResolvedValue({ homepage: HOMEPAGE }),
        getSiteSettings: vi.fn().mockResolvedValue({ site_settings: HOMEPAGE }),
      } as unknown as AdminApiClient;
      render(<SiteSettingsView api={api} canEdit />);
      await screen.findByTestId("homepage-hero-photo");
      return document.body;
    },
    fields: ["homepage-hero-photo"],
    save: /Save/,
  },
];

describe("every form waits for its photo fields before Save (slice M-Q1)", () => {
  it.each(FORMS)("$name", async ({ show, fields, save }) => {
    const form = await show();
    const button = () =>
      within(form)
        .getAllByRole("button", { name: save })
        .find((b) => b.getAttribute("type") === "submit") as HTMLButtonElement;
    await waitFor(() => expect(button().disabled).toBe(true));
    expect(within(form).getByTestId("photo-save-hold").textContent).toBe(
      PHOTO_SAVE_HOLD_TEXT.uploading,
    );
    for (const field of fields) expect(within(form).getByTestId(field)).toBeTruthy();
    // Every photo field on the form finishes (the homepage has several).
    for (const finish of within(form).getAllByRole("button", { name: /^Finish / })) {
      fireEvent.click(finish);
    }
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(within(form).queryByTestId("photo-save-hold")).toBeNull();
  });
});
