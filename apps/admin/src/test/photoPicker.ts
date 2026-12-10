import { vi } from "vitest";
import type {
  MediaSlotKey,
  PhotoPickerOption,
  PhotoPickerQuery,
  PhotoPickerResponse,
} from "../types/admin";

/** One synthetic picker photo (slice M3 tests). */
export function pickerOption(id: number, overrides: Partial<PhotoPickerOption> = {}) {
  return {
    id,
    alt_text: `Synthetic photo ${id}`,
    thumb_url: `https://media.example.test/${id}-thumb.webp`,
    url: `https://media.example.test/${id}-medium.webp`,
    focal_point: null,
    width: 1200,
    height: 900,
    eligible: true,
    reasons: [],
    ...overrides,
  } satisfies PhotoPickerOption;
}

export function pickerResponse(
  options: PhotoPickerOption[],
  slot: MediaSlotKey = "homepage",
  access: PhotoPickerResponse["access"] = { manage_library: false, clear_rights: false },
): PhotoPickerResponse {
  return { slot, label: "Homepage", options, access };
}

/** A `getPhotoPicker` fake: the same photos for every slot unless `bySlot` says otherwise. */
export function fakeGetPhotoPicker(
  options: PhotoPickerOption[] = [pickerOption(1), pickerOption(2)],
  bySlot: Partial<Record<MediaSlotKey, PhotoPickerOption[]>> = {},
  access?: PhotoPickerResponse["access"],
) {
  // Like the API, `q` narrows the list by description.
  return vi.fn(async (query: PhotoPickerQuery) => {
    const words = query.q?.trim().toLowerCase();
    const all = bySlot[query.slot] ?? options;
    const shown = words ? all.filter((o) => o.alt_text.toLowerCase().includes(words)) : all;
    return pickerResponse(shown, query.slot, access);
  });
}
