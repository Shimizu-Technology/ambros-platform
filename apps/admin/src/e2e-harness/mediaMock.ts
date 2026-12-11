import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  LibraryPhoto,
  MediaAnswersInput,
  MediaLibraryAccess,
  MediaSlotKey,
  MediaPlaceEligibility,
  MediaQuestionKey,
  MediaSlotConflict,
  MediaUploadPollResponse,
  MediaUsageScope,
  MediaUsage,
} from "../types/admin";

// The Photos screen on synthetic data, for e2e/admin-media-library.spec.ts. It mirrors the API's
// answers: the access block, the filters and pages, the upload (presign, storage POST, finalize,
// status poll), the media.rights rule, the attachment guard's message and archive refused while a
// photo is in use. Photos are tiny inline pictures; nothing leaves the browser.

/** Every media call the screen made, for the Playwright checks. */
export interface MediaRequest {
  kind: "start" | "storage" | "finalize" | "update" | "archive" | "check" | "status";
  body?: unknown;
}

function picture(fill: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="${fill}"/><circle cx="240" cy="180" r="90" fill="#ffffff" opacity="0.5"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const COLORS = ["#a9875a", "#4a433c", "#27ccc0", "#e32627", "#7a8b99", "#c9b79c"];

function photo(id: number, alt: string, overrides: Partial<LibraryPhoto> = {}): LibraryPhoto {
  const url = picture(COLORS[id % COLORS.length]!);
  return {
    id,
    object_key: `media/2026/synthetic-${id}-large.webp`,
    public_url: null,
    url,
    thumb_url: url,
    variants: { thumb: url, medium: url, large: url },
    alt_text: alt,
    credit: null,
    focal_point: null,
    width: 480,
    height: 360,
    status: "ready",
    refusal_reason: null,
    license_status: "ambros_official",
    usage_scope: "open_corporate",
    depicts_alcohol_or_tobacco: false,
    needs_supplier_clearance: false,
    shows_minors: false,
    serveable_in_current_mode: true,
    cleared_for_live: true,
    archived_at: null,
    created_at: `2026-12-${String(10 - (id % 9)).padStart(2, "0")}T01:00:00Z`,
    updated_at: "2026-12-10T01:00:00Z",
    ...overrides,
    waiting_for_approval:
      (overrides.status ?? "ready") === "ready" && overrides.cleared_for_live === false,
  };
}

const PLACES = [
  { key: "homepage", label: "Homepage", open: true, supplier: true },
  { key: "leadership", label: "Leadership portrait", open: true, supplier: true },
  { key: "history", label: "History main photo", open: true, supplier: false },
  { key: "community", label: "Community program", open: true, supplier: false },
  { key: "event", label: "Event", open: true, supplier: false },
  { key: "event_21", label: "21+ event", open: false, supplier: false },
  { key: "island_hero", label: "Island main photo", open: true, supplier: false },
  {
    key: "brand_alcohol",
    label: "Beer, wine and liquor brand pages",
    open: false,
    supplier: false,
  },
  { key: "brand_other", label: "Other brand pages", open: true, supplier: false },
  { key: "promotion_hero", label: "Promotion", open: false, supplier: false },
  { key: "reward_item", label: "Rewards item", open: false, supplier: false },
];

/** "Can be used on", by the same rules the API uses (simplified to the fixture's photos). */
function eligibility(p: LibraryPhoto): MediaPlaceEligibility[] {
  return PLACES.map((place) => {
    const reasons: string[] = [];
    if (p.status === "archived") reasons.push("It's archived.");
    if (p.status === "processing") reasons.push("It's still processing.");
    if (p.status === "refused") reasons.push("Its upload was refused.");
    const openScope = p.usage_scope === "open_corporate" || p.usage_scope === "archival_corporate";
    if (place.open) {
      if (!openScope) {
        reasons.push(
          `It's marked for ${p.usage_scope === "gated_alcohol" ? "alcohol brand photos" : "Current Guam"}, not open pages.`,
        );
      }
      if (p.depicts_alcohol_or_tobacco) reasons.push("It shows alcohol or tobacco.");
      if (place.supplier && p.needs_supplier_clearance) {
        reasons.push("It's waiting on supplier approval.");
      }
    } else if (p.depicts_alcohol_or_tobacco && openScope) {
      reasons.push("It shows alcohol or tobacco without being marked as an alcohol brand photo.");
    }
    if (p.shows_minors) reasons.push("It may show someone under 21.");
    if (!p.cleared_for_live) reasons.push("Its rights aren't cleared for the live site yet.");
    return { key: place.key, label: place.label, allowed: reasons.length === 0, reasons };
  });
}

/** The harness's beer, wine and liquor brand categories (screenFixtures.ts). */
const ALCOHOL_BRAND_CATEGORY_IDS: ReadonlySet<number> = new Set([1]);

/** Which "Can be used on" rule each picker slot follows here (the API's MediaSlots table). */
const PICKER_PLACE: Record<MediaSlotKey, string> = {
  homepage: "homepage",
  founder: "history",
  leadership: "leadership",
  history: "history",
  history_photo: "homepage",
  community: "community",
  event: "event",
  event_21: "event_21",
  island_hero: "island_hero",
  island_crest: "homepage",
  brand: "brand_other",
  promotion_hero: "promotion_hero",
  reward_item: "reward_item",
};

function placeFor(slot: MediaSlotKey, brandCategoryId?: number | null): string {
  return slot === "brand" &&
    brandCategoryId !== undefined &&
    brandCategoryId !== null &&
    ALCOHOL_BRAND_CATEGORY_IDS.has(brandCategoryId)
    ? "brand_alcohol"
    : PICKER_PLACE[slot];
}

/**
 * The place the upload check and finalize use. As on the API (answer_conflicts), a brand whose
 * kind isn't known yet is checked against the rules every brand shares: an alcohol brand's.
 */
function checkPlaceFor(slot: MediaSlotKey, brandCategoryId?: number | null): string {
  if (slot === "brand" && (brandCategoryId === undefined || brandCategoryId === null)) {
    return "brand_alcohol";
  }
  return placeFor(slot, brandCategoryId);
}

/** What a harness reason is about (the API's GUARD_REASON_FIELDS). */
function reasonKind(reason: string): string {
  if (reason.includes("under 21")) return "minors";
  if (reason.includes("marked for")) return "scope";
  if (reason.includes("shows alcohol")) return "depicts";
  if (reason.includes("rights") || reason.includes("supplier")) return "owner";
  return "other";
}

/** The upload question that decides a reason, as the API's answer_conflicts files it. */
function questionFor(
  reason: string,
  scope: MediaUsageScope,
  scopeKnown: boolean,
): MediaQuestionKey | null {
  switch (reasonKind(reason)) {
    case "minors":
      return "minors";
    case "scope":
      return scope === "gated_alcohol" ? "alcohol" : "site";
    case "depicts":
      // On Ambros, "shows alcohol" makes an alcohol brand photo: an open scope that shows
      // "alcohol or tobacco" was answered No to alcohol and Yes to tobacco.
      return scopeKnown && (scope === "open_corporate" || scope === "archival_corporate")
        ? "tobacco"
        : "alcohol";
    case "owner":
      return "owner";
    default:
      return null;
  }
}

const CONFLICT_MESSAGES: Record<MediaQuestionKey, string> = {
  minors: "can't show anyone who might be under 21.",
  site: "must be for the Ambros website, not Current Guam.",
  alcohol: "can't show alcohol or tobacco.",
  tobacco: "can't show tobacco or vaping.",
  owner: "need their rights cleared first. Only the Owner or a marketing lead can do that.",
};

const SCOPES: MediaUsageScope[] = [
  "open_corporate",
  "gated_alcohol",
  "archival_corporate",
  "current_guam",
];

/**
 * The upload check (slice M-Q0): the answers given so far, as a photo, against the spot's rule.
 * As on the API, a problem counts only if every answer still to come would have it: missing
 * flags count as "no", and a missing usage_scope is tried with every scope.
 */
function slotConflicts(
  slot: MediaSlotKey,
  brandCategoryId: number | null | undefined,
  answers: MediaAnswersInput,
  label: string,
): MediaSlotConflict[] {
  const license = answers.license_status ?? "licensed";
  const scopeKnown = answers.usage_scope !== undefined;
  const place = checkPlaceFor(slot, brandCategoryId);
  const checks = (scopeKnown ? [answers.usage_scope!] : SCOPES).map((scope) => {
    const p = photo(0, "check", {
      usage_scope: scope,
      depicts_alcohol_or_tobacco: answers.depicts_alcohol_or_tobacco ?? false,
      needs_supplier_clearance: answers.needs_supplier_clearance ?? false,
      shows_minors: answers.shows_minors ?? false,
      license_status: license,
      cleared_for_live:
        (license === "licensed" || license === "ambros_official") &&
        !(answers.needs_supplier_clearance ?? false),
    });
    return { scope, reasons: eligibility(p).find((e) => e.key === place)!.reasons };
  });
  const always = checks
    .map((c) => new Set(c.reasons.map(reasonKind)))
    .reduce((a, b) => new Set([...a].filter((kind) => b.has(kind))));
  const first = checks[0]!;
  const byQuestion = new Map<MediaQuestionKey | null, string[]>();
  for (const reason of first.reasons.filter((r) => always.has(reasonKind(r)))) {
    const question = questionFor(reason, first.scope, scopeKnown);
    byQuestion.set(question, [...(byQuestion.get(question) ?? []), reason]);
  }
  return [...byQuestion.entries()].map(([question, reasons]) => ({
    question,
    message: question ? `Photos for “${label}” ${CONFLICT_MESSAGES[question]}` : reasons.join(" "),
    reasons,
  }));
}

// One "still processing" answer, then the result (the screen polls every 1.5 seconds).
const PROCESSING_POLLS = 1;

export function createMediaMock({
  access,
  requests,
}: {
  access: MediaLibraryAccess;
  requests: MediaRequest[];
}): Partial<AdminApiClient> {
  let photos: LibraryPhoto[] = [
    photo(1, "Synthetic warehouse team loading a delivery truck at dawn", {
      credit: "Synthetic Studio",
      focal_point: "50% 40%",
    }),
    photo(2, "Synthetic island lager bottles on ice", {
      usage_scope: "gated_alcohol",
      depicts_alcohol_or_tobacco: true,
      license_status: "licensed",
    }),
    photo(3, "Synthetic supplier crate on a pallet", {
      license_status: "needs_rights",
      needs_supplier_clearance: true,
      cleared_for_live: false,
    }),
    photo(
      4,
      "Synthetic harbor at sunset with a long description that keeps going past two lines on a phone",
      {
        license_status: "needs_rights",
        cleared_for_live: false,
      },
    ),
    photo(5, "Synthetic old storefront from the early years", {
      usage_scope: "archival_corporate",
    }),
    photo(6, "Synthetic upload that wasn't a photo", {
      status: "refused",
      refusal_reason: "This file isn't a photo we can use. Try a JPG or PNG.",
      url: null,
      thumb_url: null,
      variants: { thumb: null, medium: null, large: null },
      cleared_for_live: false,
      license_status: "needs_rights",
    }),
  ];
  const usages: Record<number, MediaUsage[]> = {
    1: [
      {
        slot: "homepage",
        label: "Homepage: team photo",
        section: "homepage",
        record_type: "SiteSetting",
        record_id: 1,
        allowed: true,
      },
      {
        slot: "brand",
        label: "Brand: Synthetic Island Lager (main photo)",
        section: "brands",
        record_type: "Brand",
        record_id: 7,
        allowed: true,
      },
    ],
  };
  const uploads = new Map<
    string,
    {
      filename: string;
      status: MediaUploadPollResponse["media_upload"]["status"];
      polls: number;
      photoId: number | null;
      replaceId: number | null;
      slot: MediaSlotKey | null;
      brandCategoryId: number | null;
    }
  >();
  const placeLabel = (slot: MediaSlotKey, brandCategoryId?: number | null) =>
    PLACES.find((p) => p.key === checkPlaceFor(slot, brandCategoryId))?.label ?? "Photo";
  let nextId = 100;

  const find = (id: number) => {
    const found = photos.find((p) => p.id === id);
    if (!found) {
      throw new AdminApiError({
        status: 404,
        error: "not_found",
        code: "media_asset_not_found",
        message: "That photo doesn't exist.",
      });
    }
    return found;
  };
  const deny = () =>
    new AdminApiError({
      status: 403,
      error: "forbidden",
      code: "insufficient_permission",
      message: "You don't have access to the media library.",
    });

  function applyAnswers(p: LibraryPhoto, answers: MediaAnswersInput): LibraryPhoto {
    const { supplier_approved, supplier_approval_note, ...fields } = answers;
    const next = { ...p, ...fields } as LibraryPhoto;
    if (supplier_approved) {
      Object.assign(next, {
        license_status: "licensed",
        needs_supplier_clearance: false,
        supplier_approved_at: "2026-12-12T02:00:00Z",
        supplier_approved_by: "Synthetic Owner",
        supplier_approval_note: supplier_approval_note ?? null,
      });
    }
    next.cleared_for_live =
      (next.license_status === "licensed" || next.license_status === "ambros_official") &&
      !next.needs_supplier_clearance;
    next.waiting_for_approval = next.status === "ready" && !next.cleared_for_live;
    return next;
  }

  function clears(before: LibraryPhoto | null, answers: MediaAnswersInput): boolean {
    const license = answers.license_status;
    const licenseCleared =
      license !== undefined && license === "licensed" && license !== before?.license_status;
    const supplierCleared =
      before !== null &&
      before.needs_supplier_clearance &&
      answers.needs_supplier_clearance === false;
    return licenseCleared || supplierCleared || answers.supplier_approved === true;
  }

  const rightsError = () =>
    new AdminApiError({
      status: 403,
      error: "forbidden",
      code: "media_rights_required",
      message:
        "Only the Owner or a marketing lead can mark a photo as cleared for the live site. Save it as not cleared yet, and ask them to clear it.",
    });

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const api: Partial<AdminApiClient> = {
    // The PhotoPicker (slice M3): one slot's photos, eligible first, then the rest with reasons,
    // plus the photo a form already shows.
    getPhotoPicker: async (query) => {
      await wait(60);
      // A brand follows the kind the form chose: beer (id 1 in the harness) may use alcohol
      // brand photos, as the API's brand rule allows.
      const place = placeFor(query.slot, query.brandCategoryId);
      const verdict = (p: LibraryPhoto) => eligibility(p).find((e) => e.key === place)!;
      const option = (p: LibraryPhoto) => ({
        id: p.id,
        alt_text: p.alt_text,
        thumb_url: p.thumb_url,
        url: p.variants.medium ?? p.url,
        focal_point: p.focal_point,
        width: p.width,
        height: p.height,
        eligible: verdict(p).allowed,
        reasons: verdict(p).reasons,
      });
      const words = query.q?.trim().toLowerCase();
      const ready = [...photos]
        .filter((p) => p.status === "ready" || p.id === query.includeId)
        .filter(
          (p) =>
            !words ||
            p.id === query.includeId ||
            `${p.alt_text} ${p.credit ?? ""}`.toLowerCase().includes(words),
        )
        .sort((a, b) => b.id - a.id);
      const options = ready.map(option);
      return {
        slot: query.slot,
        label: PLACES.find((p) => p.key === place)?.label ?? "Photo",
        options: [...options.filter((o) => o.eligible), ...options.filter((o) => !o.eligible)],
        access: { manage_library: access.manage_library, clear_rights: access.clear_rights },
      };
    },
    listLibraryPhotos: async (query) => {
      await wait(60);
      let rows = photos.filter((p) => access.view_library || p.id >= 100);
      const status = query.status ?? "current";
      if (status === "current") rows = rows.filter((p) => p.status !== "archived");
      else if (status === "not_cleared") {
        rows = rows.filter((p) => p.status === "ready" && !p.cleared_for_live);
      } else if (status !== "all") rows = rows.filter((p) => p.status === status);
      const words = query.q?.trim().toLowerCase();
      if (words) {
        rows = rows.filter((p) => `${p.alt_text} ${p.credit ?? ""}`.toLowerCase().includes(words));
      }
      if (query.place) {
        rows = rows.filter((p) => eligibility(p).find((e) => e.key === query.place)?.allowed);
      }
      if (query.showsAlcohol) rows = rows.filter((p) => p.depicts_alcohol_or_tobacco);
      if (query.waitingOnSupplier) rows = rows.filter((p) => p.needs_supplier_clearance);
      if (query.mine) rows = rows.filter((p) => p.id >= 100);
      rows = [...rows].sort((a, b) => b.id - a.id);
      const perPage = query.perPage ?? 24;
      const page = query.page ?? 1;
      return {
        media_assets: rows.slice((page - 1) * perPage, page * perPage),
        meta: { page, per_page: perPage, total: rows.length },
        access,
      };
    },
    getMediaApprovalQueue: async () => {
      const waiting = photos.filter((p) => p.status === "ready" && !p.cleared_for_live);
      return {
        waiting: waiting.length,
        on_records: waiting.filter((p) => usages[p.id]?.length).length,
      };
    },
    getLibraryPhoto: async (id) => {
      await wait(40);
      const p = find(id);
      return { media_asset: p, usages: usages[id] ?? [], can_be_used_on: eligibility(p) };
    },
    updateLibraryPhoto: async (id, answers) => {
      requests.push({ kind: "update", body: answers });
      if (!access.manage_library) throw deny();
      const before = find(id);
      if (clears(before, answers) && !access.clear_rights) throw rightsError();
      const next = applyAnswers(before, answers);
      // The attachment guard: the homepage can't take a photo that shows alcohol.
      if (
        (usages[id] ?? []).some((u) => u.slot === "homepage") &&
        next.depicts_alcohol_or_tobacco
      ) {
        throw new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message:
            "Homepage: team photo uses this photo, and it shows alcohol or tobacco. Choose a different photo there first.",
        });
      }
      photos = photos.map((p) => (p.id === id ? next : p));
      return { media_asset: next };
    },
    archiveLibraryPhoto: async (id) => {
      requests.push({ kind: "archive", body: { id } });
      if (!access.manage_library) throw deny();
      const used = usages[id] ?? [];
      if (used.length > 0) {
        throw new AdminApiError({
          status: 409,
          error: "conflict",
          code: "media_in_use",
          message: `This photo is still used in ${used.length} places: ${used.map((u) => u.label).join("; ")}. Choose a different photo there first, then archive it.`,
        });
      }
      const next = {
        ...find(id),
        status: "archived" as const,
        archived_at: new Date().toISOString(),
      };
      photos = photos.map((p) => (p.id === id ? next : p));
      return { media_asset: next };
    },
    startMediaUpload: async (input) => {
      requests.push({ kind: "start", body: input });
      if (!access.can_upload) throw deny();
      const id = `upload-${uploads.size + 1}`;
      uploads.set(id, {
        filename: input.filename,
        status: "pending",
        polls: 0,
        photoId: null,
        replaceId: input.purpose === "replace" ? (input.mediaAssetId ?? null) : null,
        slot: (input.slot as MediaSlotKey | undefined) ?? null,
        brandCategoryId: input.brandCategoryId ?? null,
      });
      return {
        media_upload: {
          id,
          purpose: input.purpose,
          status: "pending",
          refusal_reason: null,
          media_asset_id: null,
        },
        upload: { url: "https://storage.example.test/", fields: { key: `incoming/${id}` } },
      };
    },
    sendFileToStorage: async (target, file, onProgress) => {
      requests.push({
        kind: "storage",
        body: { url: target.url, name: file.name, size: file.size },
      });
      // What arrived, as a picture: the shrinking check reads its size.
      try {
        const bitmap = await createImageBitmap(file);
        if (window.__ambrosHarness) {
          window.__ambrosHarness.lastStoredImageSize = {
            width: bitmap.width,
            height: bitmap.height,
          };
          const canvas = document.createElement("canvas");
          canvas.width = 1;
          canvas.height = 1;
          const context = canvas.getContext("2d");
          context?.drawImage(bitmap, 0, 0);
          window.__ambrosHarness.lastStoredCornerAlpha =
            context?.getImageData(0, 0, 1, 1).data[3] ?? null;
          // The red channel of the top-left and top-right corners (which way a photo was turned).
          const wide = document.createElement("canvas");
          wide.width = bitmap.width;
          wide.height = bitmap.height;
          const all = wide.getContext("2d");
          all?.drawImage(bitmap, 0, 0);
          window.__ambrosHarness.lastStoredCornersRed = all
            ? [
                all.getImageData(4, 4, 1, 1).data[0]!,
                all.getImageData(bitmap.width - 5, 4, 1, 1).data[0]!,
              ]
            : null;
        }
        bitmap.close();
      } catch {
        // Not a picture the browser can open (the harness's refused file): nothing to measure.
      }
      for (const step of [0.25, 0.6, 1]) {
        await wait(120);
        onProgress(step);
      }
    },
    checkMediaUpload: async (input) => {
      requests.push({ kind: "check", body: input });
      await wait(40);
      const slot = input.slot as MediaSlotKey;
      return {
        slot,
        conflicts: slotConflicts(
          slot,
          input.brandCategoryId,
          input.answers,
          placeLabel(slot, input.brandCategoryId),
        ),
      };
    },
    finalizeMediaUpload: async (uploadId, answers, options = {}) => {
      requests.push({
        kind: "finalize",
        body: { ...answers, keepInPhotos: !!options.keepInPhotos },
      });
      const upload = uploads.get(uploadId)!;
      // The API's own check: a spot's upload that can't go there needs "Save to Photos only".
      if (upload.slot && upload.replaceId === null && !options.keepInPhotos) {
        const label = placeLabel(upload.slot, upload.brandCategoryId);
        const found = slotConflicts(upload.slot, upload.brandCategoryId, answers, label);
        if (found.length > 0) {
          const details: Record<string, string[]> = {};
          for (const c of found) (details[c.question ?? "photo"] ??= []).push(c.message);
          throw new AdminApiError({
            status: 422,
            error: "validation_failed",
            code: "slot_conflict",
            message: `This photo can't be used here. ${found.map((c) => c.message).join(" ")}`,
            details,
          });
        }
      }
      if (upload.replaceId !== null) {
        const before = find(upload.replaceId);
        if (clears(before, answers) && !access.clear_rights) throw rightsError();
        upload.status = "processing";
        upload.photoId = before.id;
        return {
          media_upload: {
            id: uploadId,
            purpose: "replace",
            status: "processing",
            refusal_reason: null,
            media_asset_id: before.id,
          },
          media_asset: before,
        };
      }
      if (clears(null, answers) && !access.clear_rights) throw rightsError();
      const id = nextId++;
      const created = applyAnswers(
        photo(id, answers.alt_text ?? "", {
          status: "processing",
          url: null,
          thumb_url: null,
          variants: { thumb: null, medium: null, large: null },
        }),
        answers,
      );
      photos = [created, ...photos];
      upload.status = "processing";
      upload.photoId = id;
      return {
        media_upload: {
          id: uploadId,
          purpose: "create",
          status: "processing",
          refusal_reason: null,
          media_asset_id: id,
        },
        media_asset: created,
      };
    },
    getMediaUpload: async (uploadId) => poll(uploadId),
    // The upload tray's one request for every photo it waits on (the person's own uploads).
    getMediaUploads: async (uploadIds) => {
      requests.push({ kind: "status", body: uploadIds });
      // The e2e checks can keep status answers waiting (photos stay "getting ready").
      while (window.__ambrosHarness?.holdStatus) await wait(50);
      return {
        media_uploads: uploadIds.filter((id) => uploads.has(id)).map((id) => poll(id)),
      };
    },
  };

  function poll(uploadId: string): MediaUploadPollResponse {
    const upload = uploads.get(uploadId)!;
    upload.polls += 1;
    const refused = /not-a-photo/i.test(upload.filename);
    const reason = refused ? "This file isn't a photo we can use. Try a JPG or PNG." : null;
    if (upload.status === "processing" && upload.polls > PROCESSING_POLLS) {
      upload.status = refused ? "refused" : "ready";
      const url = picture("#27ccc0");
      photos = photos.map((p) => {
        if (p.id !== upload.photoId) return p;
        if (upload.replaceId !== null) {
          return refused
            ? p
            : { ...p, url, thumb_url: url, variants: { thumb: url, medium: url, large: url } };
        }
        return refused
          ? { ...p, status: "refused", refusal_reason: reason }
          : {
              ...p,
              status: "ready",
              url,
              thumb_url: url,
              variants: { thumb: url, medium: url, large: url },
            };
      });
    }
    const current = photos.find((p) => p.id === upload.photoId) ?? null;
    return {
      media_upload: {
        id: uploadId,
        purpose: upload.replaceId !== null ? "replace" : "create",
        status: upload.status,
        refusal_reason: upload.status === "refused" ? reason : null,
        media_asset_id: upload.photoId,
      },
      media_asset: current,
    };
  }

  return api;
}

/** What the screen may offer, per harness sign-in. */
export function harnessMediaAccess(kind: "owner" | "viewer"): MediaLibraryAccess {
  return {
    view_library: true,
    manage_library: kind === "owner",
    clear_rights: kind === "owner",
    can_upload: kind === "owner",
    upload_slots: [],
    places: PLACES.map(({ key, label }) => ({ key, label })),
  };
}
