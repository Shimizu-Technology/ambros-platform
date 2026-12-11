import { AdminApiError, UPLOAD_ABORTED_CODE, type AdminApiClient } from "./api";
import { disposeShrinkWorker, prepareUpload, type PrepareUpload } from "./downscale";
import { checkPhotoFile, conflictsFromDetails, nextPollDelay } from "./mediaAnswers";
import type { LibraryPhoto, MediaAnswersInput, MediaUploadPollResponse } from "../types/admin";

/**
 * The admin's background photo uploads (slice M-Q1). It lives in the admin shell, above the
 * screens, so photos keep uploading while staff move to another section. Each photo:
 *
 *   waiting → shrinking → waiting → sending → sent (in storage, waiting for its answers)
 *     → finishing (answers on their way) → processing (the server gets it ready) → ready
 *
 * or ends as `conflict` (its answers mean it can't go in its spot), `failed` (with a plain reason,
 * and Retry when trying again can help) or `stopped`. A photo starts sending as soon as it's
 * chosen, while staff answer the questions; the answers are sent once both are done.
 *
 * Photos are shrunk one at a time (to keep a phone's memory in check) and up to SEND_AT_ONCE are
 * sent at once. One status request a tick covers every photo the server is getting ready.
 *
 * Plain TypeScript with a subscribe/snapshot pair, so React reads it with useSyncExternalStore and
 * tests drive it directly.
 */
export const SEND_AT_ONCE = 3;
/** The most uploads one status request asks about (the API's limit). */
export const STATUS_BATCH = 50;

export type UploadItemStatus =
  | "waiting"
  | "shrinking"
  | "sending"
  | "sent"
  | "finishing"
  | "processing"
  | "ready"
  | "conflict"
  | "failed"
  | "stopped"
  /** The server kept not answering about it: it may well be fine (Retry asks again). */
  | "unknown";

/** Where a batch's photos go: the same for every photo in it. */
export interface UploadTarget {
  purpose: "create" | "replace";
  slot?: string;
  branchId?: number | null;
  brandId?: number | null;
  brandCategoryId?: number | null;
  mediaAssetId?: number;
}

/** One photo's answers, as the API's fields, and whether staff chose "Save to Photos only". */
export interface UploadAnswers {
  attributes: MediaAnswersInput;
  keepInPhotos: boolean;
}

/** One photo, as the tray and the dialog show it. */
export interface UploadItem {
  key: string;
  batchId: string;
  name: string;
  size: number;
  /** The photo as chosen, for its thumbnail (null when the browser can't make one). */
  previewUrl: string | null;
  status: UploadItemStatus;
  /** 0 to 1 while sending. */
  progress: number;
  /** Why it failed, was stopped or can't go in its spot, in plain words. */
  message: string | null;
  /** Retry can help (a connection problem), unlike a file the server refused. */
  retryable: boolean;
  /** Its answers are in (from the dialog). */
  answered: boolean;
  keepInPhotos: boolean;
  /** The photo once the server has it. */
  photo: LibraryPhoto | null;
  /** The form that started it took the finished photo (so no "ready" note is needed). */
  claimed: boolean;
}

/**
 * Why the whole queue is waiting, if it is: the sign-in ran out (401), or Clerk can't be reached
 * to check sign-ins (503 `staff_auth_unavailable`). One banner says so for every photo.
 */
export type UploadHold = "sign_in" | "service_busy";

/** The tray's one banner while the queue is held. */
export const HOLD_TEXT: Record<UploadHold, string> = {
  sign_in: "Sign in again to keep uploading",
  service_busy: "The sign-in service is busy; we'll try again",
};

export interface UploadBatch {
  id: string;
  /** What the photos are for ("Photos", "Rewards item photo"), for the tray's notes. */
  label: string;
  /** Null until staff choose where the photos go (people outside the library). */
  target: UploadTarget | null;
  answered: boolean;
}

/** A finished batch whose photos no form took: the tray says so, with "Open in Photos". */
export interface UploadNotice {
  id: string;
  batchId: string;
  text: string;
  /** The one photo to open, or null to open the Photos screen. */
  photoId: number | null;
}

export interface UploadQueueSnapshot {
  items: UploadItem[];
  batches: Record<string, UploadBatch>;
  notices: UploadNotice[];
  /** The queue is waiting (nothing new starts) until a try again works. */
  held: UploadHold | null;
}

/**
 * Called when a batch's photo is ready. Return true when the form that started it took the
 * photo; otherwise the tray offers it in Photos.
 */
export type UploadWatcher = (item: UploadItem, photo: LibraryPhoto) => boolean;

interface ItemRecord extends UploadItem {
  /** The signed-in session's client the photo started with: it never moves to another one. */
  api: AdminApiClient;
  /** The photo as chosen, until the server has it (then dropped, to free memory). */
  file: File | null;
  contentType: string;
  /** The file to send once shrunk (or the original), and its type. */
  sendFile: File | null;
  sendType: string;
  uploadId: string | null;
  /** Epoch ms after which the API no longer takes the answers. */
  expiresAt: number | null;
  /** The batch target version it was sent for: a new spot sends it again. */
  sentFor: number;
  answers: UploadAnswers | null;
  controller: AbortController | null;
  /** Times the API said the stored file was gone and it was sent again. */
  resends: number;
  /** Status checks about it that failed in a row. */
  pollFailures: number;
  /**
   * Its answers were sent at least once: the server may have taken them even if the reply never
   * came, so it's asked before the photo is ever sent again.
   */
  finalizeTried: boolean;
}

interface BatchRecord extends UploadBatch {
  version: number;
  noticed: boolean;
}

/** The API no longer has (or will never take) this stored file: it's sent again. */
const STALE_UPLOAD_CODES: ReadonlySet<string> = new Set([
  "upload_not_pending",
  "upload_missing",
  "upload_too_large",
  "media_upload_not_found",
]);
/** Asking again can't help: the person's sign-in or access changed. */
const FINAL_POLL_STATUSES: ReadonlySet<number> = new Set([403]);

/** The least time an answer window is taken to have, whatever the browser's clock says. */
const MIN_ANSWER_WINDOW_MS = 5 * 60_000;
/** Times a photo is sent again on its own (the stored file expired or went missing). */
const MAX_RESENDS = 2;

/** After a hold, the first try again waits this long, then twice as long each time (up to 2 min). */
export const HOLD_RETRY_MS = 15_000;
const HOLD_RETRY_MAX_MS = 120_000;

/** The hold a refusal means, if any: an expired sign-in, or sign-ins that can't be checked. */
function holdFor(error: unknown): UploadHold | null {
  if (!(error instanceof AdminApiError)) return null;
  if (error.status === 401) return "sign_in";
  if (error.status === 503 && error.code === "staff_auth_unavailable") return "service_busy";
  return null;
}

export const STOPPED_MESSAGE = "Stopped. Nothing was saved.";
export const SEND_FAILED_MESSAGE =
  "The photo didn't finish uploading. Check your connection and try again.";
export const LOST_MESSAGE = "We couldn't check on this photo. Look for it in Photos in a minute.";

const ACTIVE: ReadonlySet<UploadItemStatus> = new Set([
  "waiting",
  "shrinking",
  "sending",
  "sent",
  "finishing",
]);
const FINISHED: ReadonlySet<UploadItemStatus> = new Set([
  "ready",
  "conflict",
  "failed",
  "stopped",
  "unknown",
]);
/** How long the answers' request may take before the photo is offered Retry (which asks first). */
export const FINALIZE_DEADLINE_MS = 60_000;
/** How long one status request may take before it counts as a failed check. */
export const STATUS_DEADLINE_MS = 30_000;

/** The answer, or a rejection once `ms` have gone by (the request itself may still finish). */
function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Status checks that fail in a row before a photo shows as "we couldn't check". */
export const MAX_POLL_FAILURES = 5;
export const UNKNOWN_MESSAGE = "It may be fine: Retry asks again.";

/** Whether a request the pump just called has started (read after the call, which changes it). */
function startedAs(item: { status: UploadItemStatus }, status: UploadItemStatus): boolean {
  return item.status === status;
}

function revoke(url: string | null) {
  if (url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
}

export function isFinished(status: UploadItemStatus): boolean {
  return FINISHED.has(status);
}

/** Leaving the page now would lose this photo (it hasn't reached the server with its answers). */
export function isUnsent(status: UploadItemStatus): boolean {
  return ACTIVE.has(status);
}

/** Stop is offered until the answers are on their way. */
export function canStop(status: UploadItemStatus): boolean {
  return (
    status === "waiting" || status === "shrinking" || status === "sending" || status === "sent"
  );
}

function plainMessage(error: unknown, fallback: string): string {
  return error instanceof AdminApiError && error.message ? error.message : fallback;
}

/**
 * Trying the same request again can help: the connection, the server, a slow sign-in. A refusal
 * (no permission, answers that don't fit, a file that's gone) says why and offers no Retry.
 */
function transient(error: unknown): boolean {
  if (!(error instanceof AdminApiError)) return true;
  const status = error.status;
  return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;
}

export interface UploadQueueOptions {
  sendAtOnce?: number;
  pollMs?: number;
  maxPollMs?: number;
  prepare?: PrepareUpload;
  now?: () => number;
}

export class UploadQueue {
  private api: AdminApiClient;
  private readonly sendAtOnce: number;
  private readonly pollMs: number;
  private readonly maxPollMs: number;
  private readonly prepare: PrepareUpload;
  private readonly now: () => number;

  private items: ItemRecord[] = [];
  private batches = new Map<string, BatchRecord>();
  private notices: UploadNotice[] = [];
  private watchers = new Map<string, Set<UploadWatcher>>();
  private listeners = new Set<() => void>();
  private snapshot: UploadQueueSnapshot = { items: [], batches: {}, notices: [], held: null };
  private shrinking = false;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  private pollDelay: number;
  private counter = 0;
  /** Bumped by dispose(): work started before it never touches the queue again. */
  private generation = 0;
  /**
   * The queue's one hold (see UploadHold): while it's set, nothing new starts and nothing is
   * polled; requests already out finish or fail as usual. One timer (or "Try again") clears it.
   */
  private held: UploadHold | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private holdMs = HOLD_RETRY_MS;
  /**
   * A request has worked since the queue started or last came out of a hold. Until then one
   * request goes at a time, so a batch on an expired sign-in sends one doomed request, not thirty.
   */
  private trusted = false;
  /**
   * Bumped by every hold: a request that started before the latest hold and then works says
   * nothing about the sign-in now, so it can't lift the hold, its backoff or the one-at-a-time start.
   */
  private holdEpoch = 0;
  /** The batch whose questions are on screen (its dialog still owns it, even with no photos). */
  private openBatch: string | null = null;

  constructor(api: AdminApiClient, options: UploadQueueOptions = {}) {
    this.api = api;
    this.sendAtOnce = options.sendAtOnce ?? SEND_AT_ONCE;
    this.pollMs = options.pollMs ?? 1500;
    this.maxPollMs = options.maxPollMs ?? 10_000;
    this.prepare = options.prepare ?? prepareUpload;
    this.now = options.now ?? Date.now;
    this.pollDelay = this.pollMs;
  }

  /**
   * The signed-in session's client, for photos chosen from now on (one already on its way keeps
   * the client it started with). A different person signing in gets a new queue (the shell keys
   * the tray by staff member), and dispose() ends this one.
   */
  setApi(api: AdminApiClient) {
    this.api = api;
  }

  /**
   * Ends every upload (signing out, or another person signing in): stops each request, frees each
   * preview and the shrinking worker, and forgets every photo, batch, note and form waiting on
   * one. Work already in flight sees the new generation and stops.
   */
  dispose() {
    this.generation += 1;
    for (const item of this.items) {
      item.controller?.abort();
      item.controller = null;
      revoke(item.previewUrl);
      item.file = null;
      item.sendFile = null;
    }
    this.items = [];
    this.openBatch = null;
    this.batches.clear();
    this.notices = [];
    this.watchers.clear();
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.held = null;
    this.holdMs = HOLD_RETRY_MS;
    this.trusted = false;
    this.polling = false;
    this.shrinking = false;
    this.pollDelay = this.pollMs;
    disposeShrinkWorker();
    this.emit();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): UploadQueueSnapshot => this.snapshot;

  private emit() {
    const batches: Record<string, UploadBatch> = {};
    for (const batch of this.batches.values()) {
      batches[batch.id] = {
        id: batch.id,
        label: batch.label,
        target: batch.target,
        answered: batch.answered,
      };
    }
    this.snapshot = {
      items: this.items.map((item) => ({
        key: item.key,
        batchId: item.batchId,
        name: item.name,
        size: item.size,
        previewUrl: item.previewUrl,
        status: item.status,
        progress: item.progress,
        message: item.message,
        retryable: item.retryable,
        answered: item.answered,
        keepInPhotos: item.keepInPhotos,
        photo: item.photo,
        claimed: item.claimed,
      })),
      batches,
      notices: [...this.notices],
      held: this.held,
    };
    this.listeners.forEach((listener) => listener());
  }

  private update(item: ItemRecord, changes: Partial<ItemRecord>) {
    Object.assign(item, changes);
    this.emit();
  }

  private batchOf(item: ItemRecord): BatchRecord | undefined {
    return this.batches.get(item.batchId);
  }

  private live(item: ItemRecord, generation = this.generation): boolean {
    return generation === this.generation && this.items.includes(item);
  }

  /** The photo reached the server, or won't be sent again: its bytes aren't needed any more. */
  private release(item: ItemRecord) {
    item.file = null;
    item.sendFile = null;
  }

  // ---- Batches ---------------------------------------------------------------------------------

  createBatch({ label, target }: { label: string; target: UploadTarget | null }): string {
    const id = `batch-${++this.counter}`;
    this.batches.set(id, { id, label, target, answered: false, version: 0, noticed: false });
    this.emit();
    return id;
  }

  /** The batch whose dialog is on screen (null when none): it isn't pruned while it's empty. */
  setOpenBatch(batchId: string | null) {
    this.openBatch = batchId;
    if (batchId === null) this.pruneBatches();
  }

  /** Forgets batches with no photos left that no open dialog owns. */
  private pruneBatches() {
    let changed = false;
    for (const batch of [...this.batches.values()]) {
      if (batch.id === this.openBatch) continue;
      if (this.items.some((item) => item.batchId === batch.id)) continue;
      this.batches.delete(batch.id);
      this.watchers.delete(batch.id);
      changed = true;
    }
    if (changed) this.emit();
  }

  /** Forgets a batch with no photos left (a dialog closed before any photo was chosen). */
  dropBatchIfEmpty(batchId: string) {
    if (this.items.some((item) => item.batchId === batchId)) return;
    if (!this.batches.delete(batchId)) return;
    this.watchers.delete(batchId);
    this.emit();
  }

  /**
   * Where the photos go changed (staff outside the library chose a spot or an island). A photo
   * already sent for the old spot is sent again for the new one, since the spot is fixed when
   * the upload starts.
   */
  setBatchTarget(batchId: string, target: UploadTarget | null) {
    const batch = this.batches.get(batchId);
    if (!batch) return;
    if (JSON.stringify(batch.target) === JSON.stringify(target)) return;
    batch.target = target;
    batch.version += 1;
    for (const item of this.items) {
      if (item.batchId !== batchId) continue;
      if (item.status === "sending") {
        item.controller?.abort();
        item.controller = null;
        Object.assign(item, { status: "waiting", progress: 0, uploadId: null });
      } else if (item.status === "sent") {
        Object.assign(item, { status: "waiting", progress: 0, uploadId: null });
      }
    }
    this.emit();
    this.pump();
  }

  watch(batchId: string, watcher: UploadWatcher): () => void {
    const set = this.watchers.get(batchId) ?? new Set<UploadWatcher>();
    set.add(watcher);
    this.watchers.set(batchId, set);
    return () => {
      set.delete(watcher);
    };
  }

  // ---- Photos ----------------------------------------------------------------------------------

  /** Adds photos to a batch; each file that can't be used comes back with the plain reason. */
  addFiles(batchId: string, files: File[]): { added: string[]; errors: string[] } {
    const added: string[] = [];
    const errors: string[] = [];
    if (!this.batches.has(batchId)) return { added, errors };
    for (const file of files) {
      const checked = checkPhotoFile(file);
      if ("error" in checked) {
        errors.push(files.length > 1 ? `${file.name}: ${checked.error}` : checked.error);
        continue;
      }
      const key = `upload-${++this.counter}`;
      let previewUrl: string | null = null;
      try {
        previewUrl = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
      } catch {
        previewUrl = null;
      }
      this.items.push({
        key,
        batchId,
        name: file.name,
        size: file.size,
        previewUrl,
        status: "waiting",
        progress: 0,
        message: null,
        retryable: true,
        answered: false,
        keepInPhotos: false,
        photo: null,
        claimed: false,
        api: this.api,
        file,
        contentType: checked.contentType,
        sendFile: null,
        sendType: checked.contentType,
        uploadId: null,
        expiresAt: null,
        sentFor: -1,
        answers: null,
        controller: null,
        resends: 0,
        pollFailures: 0,
        finalizeTried: false,
      });
      added.push(key);
    }
    if (added.length > 0) {
      const batch = this.batches.get(batchId)!;
      // New photos in a batch that had finished: it isn't finished any more.
      batch.noticed = false;
      this.emit();
      this.pump();
    }
    return { added, errors };
  }

  /** Stops a photo that hasn't reached the server with its answers yet. */
  stop(key: string) {
    const item = this.items.find((i) => i.key === key);
    if (!item || !canStop(item.status)) return;
    item.controller?.abort();
    item.controller = null;
    this.update(item, {
      status: "stopped",
      progress: 0,
      message: STOPPED_MESSAGE,
      retryable: true,
    });
    this.settle(item);
    this.clearHoldIfIdle();
    this.pump();
  }

  /** Takes a photo off the list (stopping it first if it was still going). */
  remove(key: string) {
    const item = this.items.find((i) => i.key === key);
    if (!item || item.status === "finishing" || item.status === "processing") return;
    item.controller?.abort();
    item.controller = null;
    this.items = this.items.filter((i) => i !== item);
    revoke(item.previewUrl);
    this.release(item);
    this.emit();
    this.pruneBatches();
    this.clearHoldIfIdle();
    this.pump();
    const batch = this.batches.get(item.batchId);
    if (batch && batch.answered) this.checkBatchDone(batch);
  }

  /**
   * Tries a photo again: a failed or stopped one (its answers again, or the whole send), or one the
   * server is getting ready (asks about it now). It works whatever the hold, and it's also a "try
   * again" for the hold itself.
   */
  retry(key: string) {
    const item = this.items.find((i) => i.key === key);
    if (!item) return;
    if (item.status === "unknown") {
      const batch = this.batchOf(item);
      if (batch) batch.noticed = false;
      this.update(item, { status: "processing", message: null, pollFailures: 0 });
    }
    if (item.status === "processing") {
      this.tryAgain();
      // Ask now, not at the next tick.
      if (this.pollTimer !== null) clearTimeout(this.pollTimer);
      this.pollTimer = null;
      if (!this.held && !this.polling) void this.poll();
      return;
    }
    if (!((item.status === "failed" && item.retryable) || item.status === "stopped")) return;
    const batch = this.batchOf(item);
    if (batch) batch.noticed = false;
    item.resends = 0;
    if (item.uploadId && (this.storedStillTaken(item) || item.finalizeTried)) {
      this.update(item, { status: "sent", message: null, progress: 1 });
    } else if (item.file || item.sendFile) {
      this.update(item, { status: "waiting", message: null, progress: 0, uploadId: null });
    } else {
      return;
    }
    this.tryAgain();
    this.pump();
  }

  /** Sends a photo that can't go in its spot to Photos only (staff chose it in the tray). */
  keepInPhotos(key: string) {
    const item = this.items.find((i) => i.key === key);
    if (!item || item.status !== "conflict" || !item.answers) return;
    const batch = this.batchOf(item);
    if (batch) batch.noticed = false;
    item.resends = 0;
    item.answers = { ...item.answers, keepInPhotos: true };
    this.update(item, { keepInPhotos: true, message: null });
    if (item.uploadId && this.storedStillTaken(item)) {
      this.update(item, { status: "sent" });
      this.pump();
    } else if (item.file || item.sendFile) {
      this.update(item, { status: "waiting", uploadId: null, progress: 0 });
      this.pump();
    } else {
      this.update(item, {
        status: "failed",
        message: "This upload expired. Upload the photo again.",
        retryable: false,
      });
      this.settle(item);
    }
  }

  /** The answers for some of a batch's photos (keyed by photo); each is sent once it's stored. */
  answer(batchId: string, answers: Record<string, UploadAnswers>) {
    const batch = this.batches.get(batchId);
    if (!batch) return;
    batch.answered = true;
    for (const item of this.items) {
      if (item.batchId !== batchId) continue;
      const given = answers[item.key];
      if (!given) continue;
      item.answers = given;
      item.answered = true;
      item.keepInPhotos = given.keepInPhotos;
    }
    this.emit();
    this.pump();
    this.checkBatchDone(batch);
  }

  /**
   * A form takes a ready photo after all (it gave it back while its check couldn't answer, and
   * "Check again" worked): the tray stops offering it.
   */
  claim(key: string) {
    const item = this.items.find((i) => i.key === key);
    if (!item || item.claimed || item.status !== "ready") return;
    item.claimed = true;
    this.notices = this.notices.filter((notice) => notice.batchId !== item.batchId);
    const batch = this.batchOf(item);
    if (batch) {
      batch.noticed = false;
      this.emit();
      this.checkBatchDone(batch);
      return;
    }
    this.emit();
  }

  /**
   * The form that took a photo turned it down after all (it didn't fit, or couldn't be checked):
   * the tray offers it in Photos like any other.
   */
  unclaim(key: string) {
    const item = this.items.find((i) => i.key === key);
    if (!item || !item.claimed) return;
    item.claimed = false;
    const batch = this.batchOf(item);
    if (batch) batch.noticed = false;
    this.emit();
    this.settle(item);
  }

  /** Takes every finished photo off the list, and the notes with them. */
  clearFinished() {
    const finished = this.items.filter((item) => FINISHED.has(item.status));
    for (const item of finished) {
      revoke(item.previewUrl);
      this.release(item);
    }
    this.items = this.items.filter((item) => !FINISHED.has(item.status));
    this.notices = [];
    this.emit();
    this.pruneBatches();
    this.clearHoldIfIdle();
  }

  dismissNotice(id: string) {
    this.notices = this.notices.filter((notice) => notice.id !== id);
    this.emit();
  }

  /** Photos that would be lost if the page closed now. */
  hasUnsent(): boolean {
    return this.items.some((item) => ACTIVE.has(item.status));
  }

  // ---- The work ------------------------------------------------------------------------------

  private storedStillTaken(item: ItemRecord): boolean {
    const batch = this.batchOf(item);
    if (!batch || item.sentFor !== batch.version) return false;
    return item.expiresAt === null || item.expiresAt > this.now();
  }

  private pump() {
    // One photo is shrunk at a time: opening a 12 MP photo takes real memory on a phone.
    if (!this.shrinking) {
      const next = this.items.find(
        (item) => item.status === "waiting" && !item.sendFile && item.file,
      );
      if (next) void this.shrink(next);
    }
    // Held: nothing new starts (photos added meanwhile wait under the tray's banner).
    if (this.held) return;
    // Until a request has worked (at the start, and after a hold), one at a time.
    const limit = this.trusted ? this.sendAtOnce : 1;
    let inFlight = this.items.filter(
      (item) => item.status === "sending" || item.status === "finishing",
    ).length;
    // Answers first: their photos are already stored. A photo counts as in flight only once
    // its request has actually started (finalize may instead send it again, or give up on it).
    for (const item of [...this.items]) {
      if (inFlight >= limit) return;
      if (item.status !== "sent" || !item.answers) continue;
      void this.finalize(item);
      if (startedAs(item, "finishing")) inFlight += 1;
    }
    for (const item of [...this.items]) {
      if (inFlight >= limit) break;
      if (item.status !== "waiting" || !item.sendFile) continue;
      if (!this.batchOf(item)?.target) continue;
      void this.send(item);
      if (startedAs(item, "sending")) inFlight += 1;
    }
  }

  /** Runs the pump again on the next turn (from inside work the pump itself started). */
  private pumpSoon() {
    const generation = this.generation;
    queueMicrotask(() => {
      if (generation === this.generation) this.pump();
    });
  }

  /** A request worked: the sign-in is fine, and the normal number go at once again. */
  private worked(epoch: number) {
    // A request that started before the hold (or before a later one) and worked says nothing
    // about the sign-in now: the hold, its backoff and the one-at-a-time start all stay.
    if (this.held || epoch !== this.holdEpoch) return;
    this.holdMs = HOLD_RETRY_MS;
    if (this.trusted) return;
    this.trusted = true;
    this.pump();
  }

  /**
   * Holds the whole queue (an expired sign-in, or sign-ins that can't be checked): nothing new
   * starts and nothing is polled until the hold's timer, or "Try again", clears it.
   */
  private hold(kind: UploadHold) {
    this.held = kind;
    this.trusted = false;
    this.holdEpoch += 1;
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    if (this.holdTimer === null) {
      const wait = this.holdMs;
      this.holdMs = Math.min(this.holdMs * 2, HOLD_RETRY_MAX_MS);
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null;
        this.tryAgain();
      }, wait);
    }
    this.emit();
  }

  /**
   * Nothing is left to wait for (the last photo stopped, removed or finished): the banner goes.
   * The next request still goes alone, since the sign-in hasn't been shown to work.
   */
  private clearHoldIfIdle() {
    if (!this.held) return;
    if (this.items.some((item) => !FINISHED.has(item.status))) return;
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.held = null;
    this.trusted = false;
    this.emit();
  }

  /** Clears the hold (its timer, or "Try again"): one request goes, then the rest once it works. */
  tryAgain() {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    if (!this.held) return;
    this.held = null;
    this.emit();
    this.pump();
    this.startPolling(true);
  }

  private async shrink(item: ItemRecord) {
    const original = item.file;
    if (!original) return;
    const generation = this.generation;
    this.shrinking = true;
    this.update(item, { status: "shrinking" });
    let prepared: { file: File; contentType: string };
    try {
      prepared = await this.prepare(original, item.contentType);
    } catch {
      prepared = { file: original, contentType: item.contentType };
    }
    if (generation !== this.generation) return;
    this.shrinking = false;
    if (this.live(item)) {
      item.sendFile = prepared.file;
      item.sendType = prepared.contentType;
      // Stopped meanwhile: it stays stopped, ready to send if staff try again.
      if (item.status === "shrinking") this.update(item, { status: "waiting" });
    }
    this.pump();
  }

  private async send(item: ItemRecord) {
    const batch = this.batchOf(item);
    const target = batch?.target;
    const file = item.sendFile;
    if (!batch || !target || !file) return;
    const version = batch.version;
    const generation = this.generation;
    const api = item.api;
    const epoch = this.holdEpoch;
    const controller = new AbortController();
    item.controller = controller;
    this.update(item, { status: "sending", progress: 0, message: null });
    // Still this photo's send: not stopped, removed, moved to another spot or signed out since.
    const current = () => this.live(item, generation) && item.controller === controller;
    try {
      const started = await api.startMediaUpload(
        {
          purpose: target.purpose,
          filename: file.name,
          contentType: item.sendType,
          byteSize: file.size,
          slot: target.slot,
          branchId: target.branchId ?? undefined,
          brandId: target.brandId ?? undefined,
          brandCategoryId: target.brandCategoryId ?? undefined,
          mediaAssetId: target.mediaAssetId,
        },
        controller.signal,
      );
      if (!current()) return;
      this.worked(epoch);
      let shown = 0;
      await api.sendFileToStorage(
        started.upload,
        file,
        (fraction) => {
          if (!current()) return;
          // Whole percents only: the tray doesn't need a new picture for every packet.
          const percent = Math.floor(fraction * 100);
          if (percent === shown) return;
          shown = percent;
          this.update(item, { progress: fraction });
        },
        controller.signal,
      );
      if (!current()) return;
      // How long the API takes the answers, on this browser's clock (which may be set wrong):
      // the time left when it answered, never less than a few minutes.
      const expires = Date.parse(started.media_upload.expires_at ?? "");
      const left = Number.isNaN(expires)
        ? null
        : Math.max(expires - Date.now(), MIN_ANSWER_WINDOW_MS);
      item.controller = null;
      Object.assign(item, {
        uploadId: started.media_upload.id,
        expiresAt: left === null ? null : this.now() + left,
        sentFor: version,
        finalizeTried: false,
      });
      // Its answers, if they're in, go from the pump (finally, below).
      this.update(item, { status: "sent", progress: 1 });
    } catch (error) {
      if (!current()) return;
      item.controller = null;
      if (
        controller.signal.aborted ||
        (error instanceof AdminApiError && error.code === UPLOAD_ABORTED_CODE)
      ) {
        return;
      }
      const held = holdFor(error);
      if (held) {
        // Back where it was: it goes again once the hold clears. Only a request from since the
        // latest hold can hold again (an older refusal says nothing about the sign-in now).
        this.update(item, { status: "waiting", progress: 0, uploadId: null, message: null });
        if (epoch === this.holdEpoch) this.hold(held);
        return;
      }
      // A refusal (no permission, a file the API won't take) says why and offers no Retry.
      const retryable = transient(error);
      if (!retryable) this.release(item);
      this.update(item, {
        status: "failed",
        progress: 0,
        message: plainMessage(error, SEND_FAILED_MESSAGE),
        retryable,
      });
      this.settle(item);
    } finally {
      if (generation === this.generation) this.pump();
    }
  }

  private async finalize(item: ItemRecord) {
    if (item.status !== "sent" || !item.answers || !item.uploadId || this.held) return;
    // Its answers went before and the reply never came, and now its time looks up: ask the
    // server first, so a photo it already made is never made twice.
    if (!this.storedStillTaken(item) && item.finalizeTried) {
      const generation = this.generation;
      const epoch = this.holdEpoch;
      this.update(item, { status: "finishing", message: null });
      const looked = await this.lookUp(item, epoch);
      if (!this.live(item, generation)) return;
      if (looked === "held") {
        this.update(item, { status: "sent" });
        // Outside the try below, so the pump is ours to run (a no-op while the queue is held; a
        // refusal from before the latest hold leaves it un-held, and the photo goes again now).
        this.pumpSoon();
        return;
      }
      const status = looked?.media_upload.status;
      if (looked && status !== "pending" && status !== "expired") {
        this.adopt(item, looked);
        this.pumpSoon();
        return;
      }
      if (!looked) {
        this.update(item, {
          status: "failed",
          message: "It may have gone through already. Try again in a minute.",
          retryable: true,
        });
        this.settle(item);
        this.pumpSoon();
        return;
      }
      // The server never took it: it's safe to send again (below).
      item.finalizeTried = false;
      this.update(item, { status: "sent" });
    }
    if (!this.storedStillTaken(item)) {
      // The stored file's time is up, or it was sent for another spot: send it again (a few
      // times at most, so nothing can loop).
      if (item.resends >= MAX_RESENDS) {
        this.update(item, {
          status: "failed",
          uploadId: null,
          message: "The upload took too long and expired. Try again.",
          retryable: true,
        });
        this.settle(item);
        // The others go on: the pump runs again once this call returns.
        this.pumpSoon();
        return;
      }
      item.resends += 1;
      this.update(item, { status: "waiting", uploadId: null, progress: 0 });
      this.pumpSoon();
      return;
    }
    // One replacement at a time for a photo: a second one waiting for the same photo is refused,
    // so a photo is never replaced twice over.
    const replacing = this.batchOf(item)?.target?.mediaAssetId;
    if (
      replacing !== undefined &&
      this.items.some(
        (other) =>
          other !== item &&
          this.batchOf(other)?.target?.mediaAssetId === replacing &&
          // Still going (or not known to have finished): a ready one is done and doesn't block.
          (other.status === "finishing" ||
            other.status === "processing" ||
            other.status === "unknown"),
      )
    ) {
      this.release(item);
      this.update(item, {
        status: "failed",
        message: "This photo is already being replaced. Wait for that one, then try again.",
        retryable: false,
      });
      this.settle(item);
      this.pumpSoon();
      return;
    }
    const answers = item.answers;
    const generation = this.generation;
    const epoch = this.holdEpoch;
    this.update(item, { status: "finishing", message: null });
    item.finalizeTried = true;
    try {
      // A reply that never comes doesn't hold a sending slot forever: the photo is offered
      // Retry, which asks the server what became of these answers first.
      const answer = await withDeadline(
        item.api.finalizeMediaUpload(item.uploadId, answers.attributes, {
          keepInPhotos: answers.keepInPhotos,
        }),
        FINALIZE_DEADLINE_MS,
      );
      if (!this.live(item, generation)) return;
      this.release(item);
      this.update(item, { status: "processing", photo: answer.media_asset, pollFailures: 0 });
      this.worked(epoch);
      this.startPolling(true);
    } catch (error) {
      if (!this.live(item, generation)) return;
      const held = holdFor(error);
      if (held) {
        // Its answers go again once the hold clears; the stored file is still good.
        this.update(item, { status: "sent", message: null });
        if (epoch === this.holdEpoch) this.hold(held);
        return;
      }
      if (error instanceof AdminApiError && error.code === "slot_conflict") {
        const sentences = conflictsFromDetails(error.details).map((c) => c.message);
        this.update(item, {
          status: "conflict",
          message: sentences.length > 0 ? sentences.join(" ") : error.message,
          retryable: false,
        });
        this.settle(item);
        return;
      }
      // "Already finished": the answers may well have gone through and only the answer to them
      // was lost (a dropped connection, then Retry). Ask the server about this upload first and
      // take its photo, rather than sending the file again and making a second photo.
      if (error instanceof AdminApiError && error.code === "upload_not_pending") {
        const looked = await this.lookUp(item, epoch);
        if (!this.live(item, generation)) return;
        if (looked === "held") {
          // The sign-in ran out while asking: the answers go again once the hold clears.
          this.update(item, { status: "sent", message: null });
          return;
        }
        const row = looked;
        const status = row?.media_upload.status;
        if (row && status !== "pending" && status !== "expired") {
          this.adopt(item, row);
          return;
        }
        if (!row) {
          // No answer about it: sending it again could make a second photo, so it waits for Retry.
          this.update(item, {
            status: "failed",
            message: "It may have gone through already. Try again in a minute.",
            retryable: true,
          });
          this.settle(item);
          return;
        }
        // Truly expired, with no photo made: it's sent again below.
      }
      // The stored file is gone: send it again, but only for that reason. A sign-in or permission
      // refusal (401, 403) never sends the photo again.
      if (
        error instanceof AdminApiError &&
        STALE_UPLOAD_CODES.has(error.code) &&
        error.status !== 401 &&
        error.status !== 403
      ) {
        if (item.resends < MAX_RESENDS && (item.file || item.sendFile)) {
          item.resends += 1;
          this.update(item, { status: "waiting", uploadId: null, progress: 0 });
          return;
        }
      }
      const retryable =
        transient(error) && !(error instanceof AdminApiError && STALE_UPLOAD_CODES.has(error.code));
      if (!retryable) this.release(item);
      this.update(item, {
        status: "failed",
        message: plainMessage(error, "The photo's answers didn't send. Try again."),
        retryable,
      });
      this.settle(item);
    } finally {
      if (generation === this.generation) this.pump();
    }
  }

  // ---- Status --------------------------------------------------------------------------------

  /** Starts asking about photos the server is getting ready (the tray came on screen). */
  resume() {
    if (this.items.some((item) => item.status === "processing")) this.startPolling(true);
  }

  private startPolling(fresh: boolean) {
    if (fresh) this.pollDelay = this.pollMs;
    if (this.held || this.pollTimer !== null || this.polling) return;
    if (!this.items.some((item) => item.status === "processing")) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.poll();
    }, this.pollDelay);
  }

  private async poll() {
    const generation = this.generation;
    const epoch = this.holdEpoch;
    const waiting = this.items.filter((item) => item.status === "processing" && item.uploadId);
    if (waiting.length === 0) return;
    // Each photo is asked about with the client of the sign-in it started with.
    const groups = new Map<AdminApiClient, ItemRecord[]>();
    for (const item of waiting) groups.set(item.api, [...(groups.get(item.api) ?? []), item]);
    this.polling = true;
    try {
      rounds: for (const [api, group] of groups) {
        for (let start = 0; start < group.length; start += STATUS_BATCH) {
          // Held by an earlier answer in this round: the rest wait for the hold to clear.
          if (this.held) return;
          const chunk = group.slice(start, start + STATUS_BATCH);
          let rows: MediaUploadPollResponse[];
          try {
            // A reply that never finishes counts as a failed check, so the round goes on.
            rows = (
              await withDeadline(
                api.getMediaUploads(chunk.map((item) => item.uploadId!)),
                STATUS_DEADLINE_MS,
              )
            ).media_uploads;
          } catch (error) {
            if (generation !== this.generation) return;
            const held = holdFor(error);
            if (held) {
              // The server still has these photos: the queue waits until a try again works
              // (unless this check started before the latest hold).
              if (epoch === this.holdEpoch) {
                this.hold(held);
                return;
              }
              // A refusal from before the latest hold says nothing about the sign-in now: end this
              // round and ask again on the next one.
              break rounds;
            }
            if (error instanceof AdminApiError && FINAL_POLL_STATUSES.has(error.status)) {
              for (const item of chunk) this.lose(item, plainMessage(error, LOST_MESSAGE));
              continue;
            }
            // Connection trouble: ask again next time, a little later, but not forever: after a
            // few misses in a row the photo shows as "we couldn't check", and forms stop waiting.
            for (const item of chunk) {
              if (!this.live(item) || item.status !== "processing") continue;
              item.pollFailures += 1;
              if (item.pollFailures >= MAX_POLL_FAILURES) {
                this.update(item, { status: "unknown", message: UNKNOWN_MESSAGE, retryable: true });
                this.settle(item);
              }
            }
            continue;
          }
          if (generation !== this.generation) return;
          this.worked(epoch);
          for (const item of chunk) item.pollFailures = 0;
          const byId = new Map(
            (Array.isArray(rows) ? rows : [])
              .filter((row) => row?.media_upload?.id)
              .map((row) => [row.media_upload.id, row]),
          );
          for (const item of chunk) {
            if (!this.live(item) || item.status !== "processing") continue;
            const row = byId.get(item.uploadId!);
            if (!row) {
              this.lose(item, LOST_MESSAGE);
              continue;
            }
            this.apply(item, row);
          }
        }
      }
    } finally {
      if (generation === this.generation) this.polling = false;
    }
    if (generation !== this.generation) return;
    if (this.held) return;
    this.pollDelay = nextPollDelay(this.pollDelay, this.maxPollMs);
    this.startPolling(false);
  }

  /** The server already made this photo from these answers: the photo takes that one. */
  private adopt(item: ItemRecord, row: MediaUploadPollResponse) {
    this.release(item);
    item.finalizeTried = false;
    this.update(item, {
      status: "processing",
      photo: row.media_asset ?? item.photo,
      message: null,
      pollFailures: 0,
    });
    this.apply(item, row);
    this.startPolling(true);
  }

  /**
   * This photo's upload as the server has it now, null when it can't say, or "held" when the
   * sign-in ran out (or can't be checked) while asking.
   */
  private async lookUp(
    item: ItemRecord,
    epoch: number,
  ): Promise<MediaUploadPollResponse | null | "held"> {
    if (!item.uploadId) return null;
    try {
      const rows = (
        await withDeadline(item.api.getMediaUploads([item.uploadId]), STATUS_DEADLINE_MS)
      ).media_uploads;
      this.worked(epoch);
      return (
        (Array.isArray(rows) ? rows : []).find((row) => row?.media_upload?.id === item.uploadId) ??
        null
      );
    } catch (error) {
      const held = holdFor(error);
      if (!held) return null;
      if (epoch === this.holdEpoch) this.hold(held);
      return "held";
    }
  }

  private lose(item: ItemRecord, message: string) {
    if (!this.live(item) || item.status !== "processing") return;
    this.release(item);
    this.update(item, { status: "failed", message, retryable: false });
    this.settle(item);
  }

  private apply(item: ItemRecord, row: MediaUploadPollResponse) {
    const status = row.media_upload.status;
    if (status === "ready") {
      const photo = row.media_asset;
      this.release(item);
      // The server's thumbnail takes over from the browser's preview of the original.
      if (photo?.thumb_url && item.previewUrl) {
        revoke(item.previewUrl);
        item.previewUrl = null;
      }
      this.update(item, { status: "ready", photo, message: null });
      if (photo) {
        const watchers = [...(this.watchers.get(item.batchId) ?? [])];
        let claimed = false;
        for (const watcher of watchers) {
          try {
            if (
              watcher(
                this.snapshot.items.find((i) => i.key === item.key)!,
                photo,
              )
            ) {
              claimed = true;
            }
          } catch {
            // A form's handler failing never stops the queue.
          }
        }
        if (claimed) this.update(item, { claimed: true });
      }
      this.settle(item);
      return;
    }
    if (status === "refused" || status === "expired") {
      this.release(item);
      this.update(item, {
        status: "failed",
        photo: row.media_asset,
        message:
          row.media_upload.refusal_reason ??
          (status === "expired"
            ? "The upload took too long and expired. Upload the photo again."
            : "We couldn't use this photo. Try a different one."),
        retryable: false,
      });
      this.settle(item);
      return;
    }
    if (row.media_asset) this.update(item, { photo: row.media_asset });
  }

  /** A photo finished one way or another: the batch may be done. */
  private settle(item: ItemRecord) {
    const batch = this.batchOf(item);
    if (batch) this.checkBatchDone(batch);
    this.clearHoldIfIdle();
  }

  private checkBatchDone(batch: BatchRecord) {
    if (batch.noticed || !batch.answered) return;
    const items = this.items.filter((item) => item.batchId === batch.id);
    if (items.length === 0 || !items.every((item) => FINISHED.has(item.status))) return;
    batch.noticed = true;
    const ready = items.filter((item) => item.status === "ready" && !item.claimed && item.photo);
    if (ready.length === 0) return;
    const problems = items.filter(
      (item) => item.status === "failed" || item.status === "conflict",
    ).length;
    const text = [
      ready.length === 1 ? "Your photo is ready." : `${ready.length} photos are ready.`,
      problems === 0
        ? ""
        : problems === 1
          ? "1 couldn't be used."
          : `${problems} couldn't be used.`,
    ]
      .filter(Boolean)
      .join(" ");
    this.notices = [
      ...this.notices.filter((notice) => notice.batchId !== batch.id),
      {
        id: `notice-${++this.counter}`,
        batchId: batch.id,
        text,
        photoId: ready.length === 1 ? ready[0]!.photo!.id : null,
      },
    ];
    this.emit();
  }
}
