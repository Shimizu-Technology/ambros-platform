// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { STORAGE_UPLOAD_TIMEOUT_MS, UPLOAD_ABORTED_CODE, sendToStorage } from "./api";
import {
  EMPTY_ANSWERS,
  TOBACCO_REFUSAL,
  answerErrors,
  answersFromPhoto,
  attributesFromAnswers,
  changedAttributes,
  checkAttributesFromAnswers,
  checkPhotoFile,
  conflictWarnings,
  conflictsFromDetails,
  focalPointFrom,
  nameHint,
  parseFocalPoint,
  photoStatus,
  type PhotoAnswers,
} from "./mediaAnswers";
import type { LibraryPhoto } from "../types/admin";

function photo(overrides: Partial<LibraryPhoto> = {}): LibraryPhoto {
  return {
    id: 1,
    object_key: "media/2026/synthetic-large.webp",
    public_url: null,
    url: null,
    thumb_url: null,
    variants: { thumb: null, medium: null, large: null },
    alt_text: "Synthetic harbor",
    credit: null,
    focal_point: null,
    width: 10,
    height: 10,
    status: "ready",
    refusal_reason: null,
    license_status: "licensed",
    usage_scope: "open_corporate",
    depicts_alcohol_or_tobacco: false,
    needs_supplier_clearance: false,
    shows_minors: false,
    serveable_in_current_mode: true,
    cleared_for_live: true,
    archived_at: null,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-10T00:00:00Z",
    ...overrides,
  };
}

const ANSWERED: PhotoAnswers = {
  ...EMPTY_ANSWERS,
  altText: "Synthetic crew at the dock",
  site: "ambros",
  oldPhoto: "no",
  alcohol: "no",
  tobacco: "no",
  people: "yes",
  minors: "no",
  owner: "not_sure",
};

describe("photo answers", () => {
  it("works out where a photo may go from the plain answers", () => {
    expect(attributesFromAnswers(ANSWERED, false)).toEqual({
      alt_text: "Synthetic crew at the dock",
      credit: null,
      license_status: "needs_rights",
      usage_scope: "open_corporate",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      shows_minors: false,
    });
    expect(attributesFromAnswers({ ...ANSWERED, alcohol: "yes" }, false)).toMatchObject({
      usage_scope: "gated_alcohol",
      depicts_alcohol_or_tobacco: true,
    });
    expect(attributesFromAnswers({ ...ANSWERED, oldPhoto: "yes" }, false).usage_scope).toBe(
      "archival_corporate",
    );
    expect(attributesFromAnswers({ ...ANSWERED, site: "current" }, false).usage_scope).toBe(
      "current_guam",
    );
    // "Not sure" about under-21s counts as yes.
    expect(attributesFromAnswers({ ...ANSWERED, minors: "not_sure" }, false).shows_minors).toBe(
      true,
    );
    // No people in it: nobody under 21, whatever was picked before switching to "No people".
    expect(
      attributesFromAnswers({ ...ANSWERED, people: "no", minors: "yes" }, false).shows_minors,
    ).toBe(false);
  });

  it("checks only the questions answered so far against the spot", () => {
    expect(checkAttributesFromAnswers(EMPTY_ANSWERS, false)).toEqual({});
    expect(checkAttributesFromAnswers({ ...EMPTY_ANSWERS, site: "current" }, false)).toEqual({
      usage_scope: "current_guam",
    });
    // "Yes, there are people" says nothing about age until the next question is answered.
    expect(checkAttributesFromAnswers({ ...EMPTY_ANSWERS, people: "yes" }, false)).toEqual({});
    expect(
      checkAttributesFromAnswers({ ...EMPTY_ANSWERS, people: "yes", minors: "not_sure" }, false),
    ).toEqual({ shows_minors: true });
    expect(checkAttributesFromAnswers({ ...EMPTY_ANSWERS, people: "no" }, false)).toEqual({
      shows_minors: false,
    });
    expect(checkAttributesFromAnswers({ ...EMPTY_ANSWERS, tobacco: "yes" }, false)).toEqual({
      depicts_alcohol_or_tobacco: true,
    });
    expect(checkAttributesFromAnswers({ ...EMPTY_ANSWERS, owner: "supplier" }, false)).toEqual({
      license_status: "needs_rights",
      needs_supplier_clearance: true,
    });
  });

  it("files spot warnings under their question, and reads them back from a refusal", () => {
    const conflicts = conflictsFromDetails({
      minors: ["Photos for Rewards items can't show anyone who might be under 21."],
      photo: ["Tobacco listings never show photos."],
    });
    expect(conflicts.map((c) => c.question)).toEqual(["minors", null]);
    expect(conflictWarnings(conflicts)).toEqual({
      minors: "Photos for Rewards items can't show anyone who might be under 21.",
      photo: "Tobacco listings never show photos.",
    });
    expect(conflictsFromDetails(undefined)).toEqual([]);
  });

  it("makes a description from the record's name, or nothing", () => {
    expect(nameHint("  Synthetic Lager ", "{name} logo")).toBe("Synthetic Lager logo");
    expect(nameHint("Synthetic Canopy")).toBe("Synthetic Canopy");
    expect(nameHint("   ", "Portrait of {name}")).toBe("");
    expect(nameHint(null)).toBe("");
    // "$&" and "$1" in a name stay as typed.
    expect(nameHint("Cash $& Carry $1", "{name} logo")).toBe("Cash $& Carry $1 logo");
  });

  it("puts an alcohol-or-tobacco warning under tobacco when that's the Yes", () => {
    const conflicts = [
      { question: "alcohol" as const, message: "Can't show alcohol or tobacco.", reasons: [] },
    ];
    expect(conflictWarnings(conflicts, { alcohol: "no", tobacco: "yes" })).toEqual({
      tobacco: "Can't show alcohol or tobacco.",
    });
    expect(conflictWarnings(conflicts, { alcohol: "yes", tobacco: "yes" })).toEqual({
      alcohol: "Can't show alcohol or tobacco.",
    });
  });

  it("leaves where the photo may go out until the website and alcohol answers decide it", () => {
    expect(
      checkAttributesFromAnswers({ ...EMPTY_ANSWERS, site: "ambros" }, false).usage_scope,
    ).toBeUndefined();
    expect(
      checkAttributesFromAnswers({ ...EMPTY_ANSWERS, alcohol: "yes" }, false).usage_scope,
    ).toBeUndefined();
    expect(
      checkAttributesFromAnswers({ ...EMPTY_ANSWERS, site: "ambros", alcohol: "yes" }, false)
        .usage_scope,
    ).toBe("gated_alcohol");
    expect(
      checkAttributesFromAnswers({ ...EMPTY_ANSWERS, site: "ambros", alcohol: "no" }, false)
        .usage_scope,
    ).toBe("open_corporate");
  });

  it("only clears a photo for someone who holds the rights permission", () => {
    expect(attributesFromAnswers({ ...ANSWERED, owner: "supplier" }, false)).toMatchObject({
      license_status: "needs_rights",
      needs_supplier_clearance: true,
    });
    expect(attributesFromAnswers({ ...ANSWERED, owner: "supplier" }, true)).toMatchObject({
      license_status: "licensed",
      needs_supplier_clearance: true,
    });
    expect(attributesFromAnswers({ ...ANSWERED, owner: "ambros" }, true).license_status).toBe(
      "ambros_official",
    );
  });

  it("sends only what an edit changed, never an untouched rights answer", () => {
    const saved = photo({ license_status: "placeholder" });
    const answers = answersFromPhoto(saved);
    expect(answers.owner).toBe("not_sure");
    expect(
      changedAttributes(saved, { ...answers, altText: "Synthetic wider harbor" }, false),
    ).toEqual({ alt_text: "Synthetic wider harbor" });
    expect(changedAttributes(saved, { ...answers, owner: "supplier" }, false)).toEqual({
      license_status: "needs_rights",
      needs_supplier_clearance: true,
    });
    const gated = photo({ usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true });
    expect(answersFromPhoto(gated)).toMatchObject({ site: "ambros", alcohol: "yes" });
    expect(changedAttributes(gated, answersFromPhoto(gated), false)).toEqual({});
  });

  it("asks every question, refuses file names and tobacco", () => {
    const errors = answerErrors(EMPTY_ANSWERS);
    expect(Object.keys(errors).sort()).toEqual(
      ["alcohol", "altText", "owner", "people", "site", "tobacco"].sort(),
    );
    // The under-21 question is asked only when there are people in the photo.
    expect(answerErrors({ ...ANSWERED, minors: "" }).minors).toBe("Answer this question.");
    expect(answerErrors({ ...ANSWERED, people: "no", minors: "" })).toEqual({});
    expect(answerErrors({ ...ANSWERED, altText: "IMG_2231.jpg" }).altText).toBe(
      "Describe what's in the photo, not its file name.",
    );
    expect(answerErrors({ ...ANSWERED, tobacco: "yes" }).tobacco).toBe(TOBACCO_REFUSAL);
    expect(answerErrors(ANSWERED)).toEqual({});
  });

  // Slice M-Rights: "Supplier photo, approved" sends the approval and its note, opens again as
  // that answer, and moving off it withdraws the approval.
  it("records a supplier's approval and withdraws it", () => {
    const approved = {
      ...ANSWERED,
      owner: "supplier_approved" as const,
      approvalNote: " Email 12 Dec ",
    };
    expect(attributesFromAnswers(approved, true)).toMatchObject({
      license_status: "licensed",
      needs_supplier_clearance: false,
      supplier_approved: true,
      supplier_approval_note: "Email 12 Dec",
    });
    expect(attributesFromAnswers(ANSWERED, true)).not.toHaveProperty("supplier_approved");

    const waiting = photo({ license_status: "licensed", needs_supplier_clearance: true });
    expect(changedAttributes(waiting, approved, true)).toMatchObject({
      needs_supplier_clearance: false,
      supplier_approved: true,
      supplier_approval_note: "Email 12 Dec",
    });

    const saved = photo({
      alt_text: ANSWERED.altText,
      license_status: "licensed",
      supplier_approved_at: "2026-12-12T00:00:00Z",
      supplier_approval_note: "Email 12 Dec",
    });
    const reopened = answersFromPhoto(saved);
    expect(reopened.owner).toBe("supplier_approved");
    expect(reopened.approvalNote).toBe("Email 12 Dec");
    expect(changedAttributes(saved, reopened, true)).toEqual({});
    expect(changedAttributes(saved, { ...reopened, owner: "permission" }, true)).toEqual({
      supplier_approved: false,
    });
    expect(answerErrors({ ...approved, approvalNote: "x".repeat(301) }).approvalNote).toBe(
      "Keep the note under 300 characters.",
    );
  });

  it("names the status in plain words", () => {
    expect(photoStatus(photo()).label).toBe("Ready");
    expect(photoStatus(photo({ cleared_for_live: false })).label).toBe("Waiting for approval");
    expect(photoStatus(photo({ status: "processing" })).label).toBe("Processing");
    expect(photoStatus(photo({ status: "refused" })).label).toBe("Refused");
    expect(photoStatus(photo({ status: "archived" })).label).toBe("Archived");
  });

  it("accepts iPhone photos without a type and refuses other files plainly", () => {
    expect(checkPhotoFile({ name: "IMG_1.HEIC", type: "", size: 10 })).toEqual({
      contentType: "image/heic",
    });
    expect(checkPhotoFile({ name: "notes.pdf", type: "application/pdf", size: 10 })).toEqual({
      error: "Upload a JPG, PNG, WebP or HEIC photo.",
    });
    expect(checkPhotoFile({ name: "big.jpg", type: "image/jpeg", size: 30_000_000 })).toEqual({
      error: "Photos can be up to 25 MB.",
    });
  });

  it("turns a click into a focus point and back", () => {
    expect(focalPointFrom(30, 75, 200, 100)).toBe("15% 75%");
    expect(focalPointFrom(-5, 120, 200, 100)).toBe("0% 100%");
    expect(parseFocalPoint("15% 75%")).toEqual([15, 75]);
    expect(parseFocalPoint(null)).toEqual([50, 50]);
  });
});

describe("sendToStorage (the presigned POST)", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A stand-in XMLHttpRequest. `hold` keeps the request open until aborted or timed out. */
  function fakeXhr(status: number, { hold = false }: { hold?: boolean } = {}) {
    const sent: {
      method?: string;
      url?: string;
      body?: FormData;
      timeout?: number;
      aborted: boolean;
      xhr?: { ontimeout: (() => void) | null };
    } = { aborted: false };
    class FakeXhr {
      status = 0;
      timeout = 0;
      upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      ontimeout: (() => void) | null = null;
      open(method: string, url: string) {
        sent.method = method;
        sent.url = url;
      }
      abort() {
        sent.aborted = true;
        this.onabort?.();
      }
      send(body: FormData) {
        sent.body = body;
        sent.timeout = this.timeout;
        sent.xhr = this;
        this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 } as ProgressEvent);
        if (hold) return;
        this.status = status;
        this.onload?.();
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    return sent;
  }

  it("posts the fields first and the file last, straight to storage, with progress", async () => {
    const sent = fakeXhr(204);
    const progress: number[] = [];
    const file = new File(["abc"], "harbor.jpg", { type: "image/jpeg" });
    await sendToStorage(
      { url: "https://storage.example.test/", fields: { key: "incoming/x", policy: "p" } },
      file,
      (fraction) => progress.push(fraction),
    );
    expect(sent.method).toBe("POST");
    expect(sent.url).toBe("https://storage.example.test/");
    expect([...sent.body!.keys()]).toEqual(["key", "policy", "file"]);
    expect(progress).toEqual([0.5, 1]);
  });

  it("says plainly when storage refuses the file", async () => {
    fakeXhr(403);
    await expect(
      sendToStorage(
        { url: "https://storage.example.test/", fields: {} },
        new File(["a"], "a.jpg"),
        () => {},
      ),
    ).rejects.toMatchObject({
      message: "The photo didn't finish uploading. Check your connection and try again.",
    });
  });

  it("stops the request when the signal fires, and has a time limit", async () => {
    const sent = fakeXhr(204, { hold: true });
    const controller = new AbortController();
    const upload = sendToStorage(
      { url: "https://storage.example.test/", fields: {} },
      new File(["a"], "a.jpg"),
      () => {},
      controller.signal,
    );
    expect(sent.timeout).toBe(STORAGE_UPLOAD_TIMEOUT_MS);
    controller.abort();
    await expect(upload).rejects.toMatchObject({ code: UPLOAD_ABORTED_CODE });
    expect(sent.aborted).toBe(true);
  });

  it("never starts when the signal already fired", async () => {
    const sent = fakeXhr(204);
    const controller = new AbortController();
    controller.abort();
    await expect(
      sendToStorage(
        { url: "https://storage.example.test/", fields: {} },
        new File(["a"], "a.jpg"),
        () => {},
        controller.signal,
      ),
    ).rejects.toMatchObject({ code: UPLOAD_ABORTED_CODE });
    expect(sent.method).toBeUndefined();
  });

  it("says plainly when the upload times out", async () => {
    const sent = fakeXhr(204, { hold: true });
    const upload = sendToStorage(
      { url: "https://storage.example.test/", fields: {} },
      new File(["a"], "a.jpg"),
      () => {},
      undefined,
      50,
    );
    expect(sent.timeout).toBe(50);
    sent.xhr!.ontimeout?.();
    await expect(upload).rejects.toMatchObject({
      code: "storage_upload_timeout",
      message: "The upload took too long. Check your connection, then try again.",
    });
  });
});
