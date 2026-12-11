import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { AdminApiClient } from "../lib/api";
import type { PrepareUpload } from "../lib/downscale";
import {
  isUnsent,
  UploadQueue,
  type UploadItem,
  type UploadQueueSnapshot,
} from "../lib/uploadQueue";
import { MediaUploadDialog, targetFor, type UploadRequest } from "./MediaUploadDialog";
import { UploadTray } from "./UploadTray";

export interface UploadQueueContextValue {
  queue: UploadQueue;
  /** Opens the questions for new photos and returns the batch the photos will be in. */
  openUploader: (request: UploadRequest) => string;
  /** Opens the questions again for a batch still waiting for its answers. */
  reopen: (batchId: string) => void;
}

const UploadQueueContext = createContext<UploadQueueContextValue | null>(null);

/** The admin's upload tray, or null outside it (a screen rendered on its own in a test). */
export function useUploadQueue(): UploadQueueContextValue | null {
  return useContext(UploadQueueContext);
}

const EMPTY: UploadQueueSnapshot = { items: [], batches: {}, notices: [], held: null };
const noQueue = () => () => {};
const emptySnapshot = () => EMPTY;

/** The tray's photos, kept up to date. */
export function useUploadSnapshot(queue: UploadQueue | null | undefined): UploadQueueSnapshot {
  return useSyncExternalStore(
    queue ? queue.subscribe : noQueue,
    queue ? queue.getSnapshot : emptySnapshot,
    queue ? queue.getSnapshot : emptySnapshot,
  );
}

/** One batch's first photo (a picker's batch has one), or null once it's gone. */
export function useUploadItem(
  queue: UploadQueue | null | undefined,
  batchId: string | null,
): UploadItem | null {
  const snapshot = useUploadSnapshot(queue);
  if (!batchId) return null;
  return snapshot.items.find((item) => item.batchId === batchId) ?? null;
}

export const LEAVE_WHILE_UPLOADING =
  "Photos are still uploading. If you leave now, they won't be saved.";

export interface UploadQueueProviderProps {
  api: AdminApiClient;
  /**
   * Opens a photo in Photos (or the Photos screen when null); `then` runs only if the move to
   * Photos goes ahead (staff may choose to stay on unsaved changes).
   */
  onOpenPhoto: (photoId: number | null, then?: () => void) => void;
  children?: ReactNode;
  /** Tests make these fast, or skip the shrinking. */
  pollMs?: number;
  maxPollMs?: number;
  prepare?: PrepareUpload;
  checkDelayMs?: number;
}

/**
 * Background photo uploads for the whole admin (slice M-Q1). It sits above the screens, so photos
 * keep uploading while staff move between sections, and draws the one upload tray and the one
 * "Add photos" dialog. A page reload or closing the tab ends the uploads, so the browser asks
 * first while photos are still on their way. The shell keys it by the signed-in staff member, and
 * it ends every upload when it goes away.
 */
export function UploadQueueProvider({
  api,
  onOpenPhoto,
  children,
  pollMs,
  maxPollMs,
  prepare,
  checkDelayMs,
}: UploadQueueProviderProps) {
  const [queue] = useState(() => new UploadQueue(api, { pollMs, maxPollMs, prepare }));
  useEffect(() => {
    queue.setApi(api);
  }, [api, queue]);
  // Signing out (or another person signing in) ends every upload: the tray goes with the session
  // that started it, so nothing of one person's ever goes up under another's sign-in.
  useEffect(() => {
    queue.resume();
    return () => queue.dispose();
  }, [queue]);

  // Each batch's request (where its photos go, how the questions start), for the dialog.
  const requests = useRef(new Map<string, UploadRequest>());
  // The batch whose questions are on screen; `shownBatch` stays set while the dialog closes.
  const [dialogBatch, setDialogBatch] = useState<string | null>(null);
  const [shownBatch, setShownBatch] = useState<string | null>(null);
  const [openCount, setOpenCount] = useState(0);
  const dialogRef = useRef<string | null>(null);
  dialogRef.current = dialogBatch;

  const show = useCallback(
    (batchId: string) => {
      // The dialog owns its batch while it's open, even with no photos in it yet.
      queue.setOpenBatch(batchId);
      setShownBatch(batchId);
      setDialogBatch(batchId);
      setOpenCount((count) => count + 1);
    },
    [queue],
  );

  const openUploader = useCallback(
    (request: UploadRequest) => {
      const label = request.label ?? (request.replacing ? "Replacement photo" : "Photos");
      const batchId = queue.createBatch({ label, target: targetFor(request) });
      requests.current.set(batchId, request);
      show(batchId);
      return batchId;
    },
    [queue, show],
  );

  const reopen = useCallback(
    (batchId: string) => {
      if (requests.current.has(batchId)) show(batchId);
    },
    [show],
  );

  const closeDialog = useCallback(() => {
    const batchId = dialogRef.current;
    setDialogBatch(null);
    // A dialog closed before any photo was chosen leaves nothing behind (nor does any other
    // batch left with no photos).
    queue.setOpenBatch(null);
    if (batchId) queue.dropBatchIfEmpty(batchId);
  }, [queue]);

  const snapshot = useUploadSnapshot(queue);
  // A batch the tray no longer has (cleared, or closed empty) needs its request no more.
  useEffect(() => {
    for (const batchId of [...requests.current.keys()]) {
      if (!snapshot.batches[batchId] && batchId !== dialogBatch) requests.current.delete(batchId);
    }
  }, [snapshot, dialogBatch]);

  const unsent = snapshot.items.some((item) => isUnsent(item.status));
  useEffect(() => {
    if (!unsent) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older browsers show the prompt only when this is set (they ignore the text).
      event.returnValue = LEAVE_WHILE_UPLOADING;
      return LEAVE_WHILE_UPLOADING;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  const value = useMemo(() => ({ queue, openUploader, reopen }), [queue, openUploader, reopen]);
  const request = shownBatch ? requests.current.get(shownBatch) : undefined;
  const canAnswer = useCallback(
    (batchId: string) => requests.current.has(batchId) && dialogBatch !== batchId,
    [dialogBatch],
  );

  return (
    <UploadQueueContext.Provider value={value}>
      {children}
      <UploadTray
        queue={queue}
        snapshot={snapshot}
        onOpenPhoto={onOpenPhoto}
        onAnswer={reopen}
        canAnswer={canAnswer}
      />
      {shownBatch && request && (
        <MediaUploadDialog
          key={`${shownBatch}-${openCount}`}
          api={api}
          queue={queue}
          batchId={shownBatch}
          request={request}
          open={dialogBatch === shownBatch}
          onClose={closeDialog}
          checkDelayMs={checkDelayMs}
        />
      )}
    </UploadQueueContext.Provider>
  );
}
