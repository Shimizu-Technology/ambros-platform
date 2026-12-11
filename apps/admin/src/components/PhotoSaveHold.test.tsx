// @vitest-environment jsdom
import "../test/editorDom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminApiClient } from "../lib/api";
import { PHOTO_SAVE_HOLD_TEXT, usePhotoSaveHold } from "../lib/photoSaveHold";
import { fakeGetPhotoPicker, pickerOption, pickerResponse } from "../test/photoPicker";
import type { LibraryPhoto, PhotoPickerQuery } from "../types/admin";
import { scrollLockCount, unlockScroll } from "../ui";
import { LeadershipView } from "./LeadershipView";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";
import { PromotionsView } from "./PromotionsView";
import { UploadQueueProvider } from "./UploadQueueProvider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  while (scrollLockCount() > 0) unlockScroll();
});

/**
 * The upload calls a form's photo field makes, with the server "getting the photo ready" until the
 * test lets it be ready. The new photo is #50 and fits every spot.
 */
function uploadApi(alt = "Synthetic new photo") {
  const state = { ready: false };
  const photo = { id: 50, alt_text: alt, thumb_url: null } as unknown as LibraryPhoto;
  const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) =>
    query.includeId === 50
      ? pickerResponse([pickerOption(50, { alt_text: alt })], query.slot)
      : await fakeGetPhotoPicker([pickerOption(1)])(query),
  );
  const api = {
    getPhotoPicker,
    checkMediaUpload: vi.fn(async () => ({ slot: "", conflicts: [] })),
    startMediaUpload: vi.fn(async () => ({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "pending",
        refusal_reason: null,
        media_asset_id: null,
      },
      upload: { url: "https://storage.example.test/", fields: {} },
    })),
    sendFileToStorage: vi.fn(async () => undefined),
    finalizeMediaUpload: vi.fn(async () => ({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "processing",
        refusal_reason: null,
        media_asset_id: 50,
      },
      media_asset: photo,
    })),
    getMediaUploads: vi.fn(async () => ({
      media_uploads: [
        {
          media_upload: {
            id: "up-1",
            purpose: "create",
            status: state.ready ? "ready" : "processing",
            refusal_reason: null,
            media_asset_id: 50,
          },
          media_asset: photo,
        },
      ],
    })),
  };
  return { api, state };
}

function InTray({ api, children }: { api: AdminApiClient; children: ReactNode }) {
  return (
    <UploadQueueProvider
      api={api}
      onOpenPhoto={vi.fn()}
      pollMs={1}
      maxPollMs={1}
      checkDelayMs={0}
      prepare={async (file, contentType) => ({ file, contentType, shrunk: false })}
    >
      {children}
    </UploadQueueProvider>
  );
}

function answer(scope: HTMLElement, question: string, option: string) {
  const group = within(scope).queryByRole("radiogroup", { name: question });
  if (!group) return;
  fireEvent.click(within(group).getByRole("radio", { name: option }));
}

/** Uploads a new photo from a photo field and answers its questions. */
async function uploadFrom(field: HTMLElement) {
  fireEvent.click(within(field).getByRole("button", { name: /Choose photo|Change photo/ }));
  const picker = await screen.findByTestId("photo-picker-dialog");
  await within(picker).findByTestId("photo-picker-grid");
  fireEvent.click(within(picker).getByTestId("photo-picker-upload"));
  const upload = await screen.findByTestId("media-upload-dialog");
  fireEvent.change(within(upload).getByTestId("photo-file-input"), {
    target: { files: [new File(["synthetic"], "new.jpg", { type: "image/jpeg" })] },
  });
  answer(upload, "Are there people in the photo?", "No people");
  answer(upload, "Does this photo show alcohol?", "No");
  answer(upload, "Does it show tobacco or vaping?", "No");
  answer(upload, "Which website is this photo for?", "Ambros");
  answer(upload, "Is this an old photo for the history pages?", "No");
  answer(upload, "Who owns this photo?", "Not sure");
  const description = within(upload).getByLabelText(
    "Describe the photo for people who can't see it",
  ) as HTMLTextAreaElement;
  if (!description.value) {
    fireEvent.change(description, { target: { value: "Synthetic new photo" } });
  }
  fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
  await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
}

describe("usePhotoSaveHold (slice M-Q1 review)", () => {
  function Form() {
    const hold = usePhotoSaveHold();
    return (
      <>
        <button type="button" onClick={() => hold.track("logo")(true, "checking")}>
          Logo busy
        </button>
        <button type="button" onClick={() => hold.track("hero")(true, "answers")}>
          Hero busy
        </button>
        <button type="button" onClick={() => hold.track("logo")(false)}>
          Logo done
        </button>
        <button type="button" onClick={() => hold.track("hero")(false)}>
          Hero done
        </button>
        <PhotoSaveHoldNote reason={hold.reason} />
        <button type="submit" disabled={hold.holding}>
          Save
        </button>
      </>
    );
  }

  it("holds Save while any photo field is busy, and names the reason that matters most", () => {
    render(<Form />);
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    expect(screen.queryByTestId("photo-save-hold")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Logo busy" }));
    expect(screen.getByTestId("photo-save-hold").textContent).toBe(PHOTO_SAVE_HOLD_TEXT.checking);
    fireEvent.click(screen.getByRole("button", { name: "Hero busy" }));
    expect(save.disabled).toBe(true);
    // Waiting for answers is what staff can do something about first.
    expect(screen.getByTestId("photo-save-hold").textContent).toBe(PHOTO_SAVE_HOLD_TEXT.answers);
    fireEvent.click(screen.getByRole("button", { name: "Logo done" }));
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Hero done" }));
    expect(save.disabled).toBe(false);
    expect(screen.queryByTestId("photo-save-hold")).toBeNull();
  });
});

describe("forms wait for a new photo before Save (slice M-Q1 review)", () => {
  it("Promotions: Save waits, says why, and the photo fills in", async () => {
    const { api, state } = uploadApi();
    const promotions = {
      ...api,
      listPromotions: vi.fn().mockResolvedValue({
        promotions: [],
        eligible_brands: [],
        hero_media_options: [],
        compliance_template: {
          version: "v1",
          placeholders: [],
          mailing_address_placeholder: "",
          official_rules_markdown: "",
          sase_amoe_instructions: "",
        },
        can_manage: true,
      }),
      createPromotion: vi.fn(),
    } as unknown as AdminApiClient;
    render(
      <InTray api={promotions}>
        <PromotionsView api={promotions} canManage />
      </InTray>,
    );
    const field = await screen.findByTestId("promotion-hero");
    await uploadFrom(field);
    const publish = (await screen.findByRole("button", {
      name: /^(Publish|Save)$/,
    })) as HTMLButtonElement;
    await waitFor(() => expect(publish.disabled).toBe(true));
    expect(screen.getByTestId("photo-save-hold").textContent).toBe(PHOTO_SAVE_HOLD_TEXT.uploading);
    expect(within(field).getByTestId("promotion-hero-pending").textContent).toContain(
      "Save waits until then",
    );
    act(() => {
      state.ready = true;
    });
    await waitFor(() =>
      expect(within(field).getByTestId("promotion-hero-current").textContent).toBe(
        "Synthetic new photo",
      ),
    );
    // Let go in the same render that shows the new photo.
    expect(publish.disabled).toBe(false);
    expect(screen.queryByTestId("photo-save-hold")).toBeNull();
  });

  it("Leadership: Save waits for the new portrait, and a submit meanwhile does nothing", async () => {
    const { api, state } = uploadApi("Portrait of Synthetic Leader");
    const leadership = {
      ...api,
      listLeadershipProfiles: vi.fn().mockResolvedValue({ leadership_profiles: [] }),
      createLeadershipProfile: vi.fn(),
    } as unknown as AdminApiClient & { createLeadershipProfile: ReturnType<typeof vi.fn> };
    render(
      <InTray api={leadership}>
        <LeadershipView api={leadership} />
      </InTray>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Add a leader/ }));
    const form = screen.getByTestId("leadership-form");
    const inputs = within(form).getAllByRole("textbox");
    fireEvent.change(inputs[0]!, { target: { value: "Synthetic Leader" } });
    fireEvent.change(inputs[1]!, { target: { value: "General Manager" } });
    await uploadFrom(within(form).getByTestId("leadership-portrait"));
    const save = within(form).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(true));
    expect(within(form).getByTestId("photo-save-hold")).toBeTruthy();
    fireEvent.submit(form);
    expect(leadership.createLeadershipProfile).not.toHaveBeenCalled();
    act(() => {
      state.ready = true;
    });
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(within(form).getByTestId("leadership-portrait-current").textContent).toBe(
      "Portrait of Synthetic Leader",
    );
  });
});
