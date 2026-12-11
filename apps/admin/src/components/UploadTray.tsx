import { useState } from "react";
import { ChevronDown, ChevronUp, ImageOff, X } from "lucide-react";
import {
  canStop,
  isFinished,
  HOLD_TEXT,
  type UploadItem,
  type UploadQueue,
  type UploadQueueSnapshot,
} from "../lib/uploadQueue";
import { Button, IconButton } from "../ui";
import { cx } from "../ui/cx";

/** One photo's state in plain words (the percent is shown beside it, never announced). */
export function uploadStatusText(item: UploadItem): string {
  switch (item.status) {
    case "waiting":
      return "Waiting";
    case "shrinking":
      return "Shrinking";
    case "sending":
      return "Sending";
    case "sent":
      return item.answered ? "Sent" : "Sent, waiting for your answers";
    case "finishing":
    case "processing":
      return "Getting ready";
    case "ready":
      return item.claimed ? "Ready, added to the form" : "Ready";
    case "conflict":
      return "Can't go here";
    case "failed":
      return item.retryable ? "Didn't upload" : "Couldn't be used";
    case "stopped":
      return "Stopped";
    case "unknown":
      return "We couldn't check this photo";
  }
}

/** "Uploading 2 of 5 · 1 needs a look" for the tray's one summary line. */
export function traySummary(items: UploadItem[]): string {
  const total = items.length;
  const finished = items.filter((item) => isFinished(item.status)).length;
  const ready = items.filter((item) => item.status === "ready").length;
  const problems = items.filter(
    (item) => item.status === "failed" || item.status === "conflict" || item.status === "unknown",
  ).length;
  const waitingAnswers = items.filter((item) => !item.answered && !isFinished(item.status)).length;
  const parts: string[] = [];
  const unfinished = items.filter((item) => !isFinished(item.status));
  // Everything still going is only waiting for its answers: say that, not "Uploading 0 of 3".
  if (
    unfinished.length > 0 &&
    unfinished.every((item) => item.status === "sent" && !item.answered)
  ) {
    parts.push(
      unfinished.length === 1
        ? "1 photo waiting for your answers"
        : `${unfinished.length} photos waiting for your answers`,
    );
    if (finished > 0) parts.push(`${finished} done`);
    if (problems > 0) parts.push(problems === 1 ? "1 needs a look" : `${problems} need a look`);
    return parts.join(" · ");
  }
  if (finished < total) parts.push(`Uploading ${finished} of ${total} done`);
  else if (ready > 0) parts.push(ready === 1 ? "1 photo ready" : `${ready} photos ready`);
  else parts.push(total === 1 ? "1 upload finished" : `${total} uploads finished`);
  if (waitingAnswers > 0) {
    parts.push(
      waitingAnswers === 1 ? "1 needs your answers" : `${waitingAnswers} need your answers`,
    );
  }
  if (problems > 0) parts.push(problems === 1 ? "1 needs a look" : `${problems} need a look`);
  return parts.join(" · ");
}

export interface UploadTrayProps {
  queue: UploadQueue;
  snapshot: UploadQueueSnapshot;
  /** Opens a photo in Photos (or the Photos screen when null); `then` runs once it does. */
  onOpenPhoto: (photoId: number | null, then?: () => void) => void;
  /** Opens the questions again for photos still waiting for their answers. */
  onAnswer: (batchId: string) => void;
  /** Whether the questions can still be opened for this batch. */
  canAnswer: (batchId: string) => boolean;
}

/**
 * The one place uploads show their progress (slice M-Q1), like Google Photos: a card at the
 * bottom right on a computer, a bar along the bottom on a phone. Each photo has its own line with
 * Stop, Retry or Open, and the whole box folds down to its summary. The summary is a polite live
 * region that changes when a photo changes state (never with the percent), and focus never moves
 * here on its own.
 */
export function UploadTray({ queue, snapshot, onOpenPhoto, onAnswer, canAnswer }: UploadTrayProps) {
  const [collapsed, setCollapsed] = useState(false);
  const { items, notices, held } = snapshot;
  if (items.length === 0 && notices.length === 0) return null;
  const busy = items.some((item) => !isFinished(item.status));
  // "Answer questions" once per batch, on its first photo still waiting for answers.
  const askedFor = new Set<string>();

  return (
    <section
      aria-label="Photo uploads"
      data-testid="upload-tray"
      data-collapsed={collapsed ? "true" : "false"}
      className={cx(
        "fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-white shadow-[0_-8px_24px_rgba(0,0,0,0.12)]",
        "pb-[env(safe-area-inset-bottom)]",
        "sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[26rem] sm:rounded-xl sm:border sm:pb-0 sm:shadow-xl",
      )}
    >
      <div className="flex items-center gap-2 py-1 pl-4 pr-1">
        <p
          className="min-w-0 flex-1 text-[15px] font-semibold text-neutral-900"
          aria-live="polite"
          data-testid="upload-tray-summary"
        >
          {items.length > 0 ? traySummary(items) : "Uploads"}
        </p>
        <IconButton
          label={collapsed ? "Show uploads" : "Hide uploads"}
          aria-expanded={!collapsed}
          icon={
            collapsed ? (
              <ChevronUp className="h-5 w-5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-5 w-5" aria-hidden="true" />
            )
          }
          onClick={() => setCollapsed((value) => !value)}
          data-testid="upload-tray-toggle"
        />
        {!busy && (
          <IconButton
            label="Close uploads"
            icon={<X className="h-5 w-5" aria-hidden="true" />}
            onClick={() => queue.clearFinished()}
            data-testid="upload-tray-close"
          />
        )}
      </div>

      {held && (
        <div
          role="status"
          data-testid="upload-tray-held"
          className="flex flex-wrap items-center gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-[15px] text-amber-950"
        >
          <span className="min-w-0 flex-1 basis-40">{HOLD_TEXT[held]}</span>
          <Button
            variant="secondary"
            onClick={() => queue.tryAgain()}
            data-testid="upload-tray-try-again"
          >
            Try again
          </Button>
        </div>
      )}

      {!collapsed && (
        <div className="max-h-[45vh] overflow-y-auto overscroll-contain border-t border-hairline sm:max-h-[60vh]">
          {notices.map((notice) => (
            <div
              key={notice.id}
              role="status"
              data-testid="upload-tray-notice"
              className="flex flex-wrap items-center gap-2 border-b border-hairline bg-emerald-50 px-4 py-2 text-[15px] text-emerald-950"
            >
              <span className="min-w-0 flex-1 basis-40">{notice.text}</span>
              <Button
                variant="secondary"
                onClick={() =>
                  // The note goes only if Photos actually opens (staff may stay on unsaved work).
                  onOpenPhoto(notice.photoId, () => queue.dismissNotice(notice.id))
                }
                data-testid="upload-tray-open-photos"
              >
                Open in Photos
              </Button>
              <IconButton
                label="Dismiss"
                icon={<X className="h-4 w-4" aria-hidden="true" />}
                onClick={() => queue.dismissNotice(notice.id)}
              />
            </div>
          ))}
          <ul data-testid="upload-tray-list">
            {items.map((item) => {
              const thumb = item.photo?.thumb_url ?? item.previewUrl;
              const askHere =
                !item.answered &&
                !isFinished(item.status) &&
                !askedFor.has(item.batchId) &&
                canAnswer(item.batchId);
              if (askHere) askedFor.add(item.batchId);
              return (
                <li
                  key={item.key}
                  data-testid="upload-row"
                  data-status={item.status}
                  className="flex items-start gap-3 border-b border-hairline px-4 py-2 last:border-b-0"
                >
                  {thumb ? (
                    <img
                      // A new picture is a new element, so a preview that failed to load never
                      // hides the server's thumbnail that replaces it.
                      key={thumb}
                      src={thumb}
                      alt=""
                      className="mt-1 h-11 w-11 shrink-0 rounded-sm bg-neutral-100 object-cover"
                      onError={(event) => {
                        event.currentTarget.style.visibility = "hidden";
                      }}
                    />
                  ) : (
                    <span className="mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-sm bg-neutral-100 text-neutral-400">
                      <ImageOff className="h-5 w-5" aria-hidden="true" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-[15px] text-neutral-900" title={item.name}>
                      {item.photo?.alt_text && item.status === "ready"
                        ? item.photo.alt_text
                        : item.name}
                    </p>
                    <p
                      className={cx(
                        "text-sm",
                        item.status === "failed" || item.status === "conflict"
                          ? "font-medium text-red-800"
                          : item.status === "ready"
                            ? "text-emerald-800"
                            : "text-neutral-600",
                      )}
                      data-testid="upload-row-status"
                    >
                      {uploadStatusText(item)}
                      {item.status === "sending" && !held && (
                        <span aria-hidden="true"> {Math.round(item.progress * 100)}%</span>
                      )}
                      {item.message && item.status !== "stopped" ? `: ${item.message}` : ""}
                    </p>
                    {item.status === "sending" && !held && (
                      <div
                        role="progressbar"
                        aria-label={`Sending ${item.name}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(item.progress * 100)}
                        className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-200"
                      >
                        <div
                          className="h-full bg-neutral-900 transition-[width] duration-150 motion-reduce:transition-none"
                          style={{ width: `${Math.round(item.progress * 100)}%` }}
                        />
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {askHere && (
                        <Button
                          variant="primary"
                          onClick={() => onAnswer(item.batchId)}
                          data-testid="upload-row-answer"
                        >
                          Answer questions
                        </Button>
                      )}
                      {item.status === "conflict" && (
                        <Button
                          variant="secondary"
                          onClick={() => queue.keepInPhotos(item.key)}
                          data-testid="upload-row-keep"
                        >
                          Save to Photos only
                        </Button>
                      )}
                      {((item.status === "failed" && item.retryable) ||
                        item.status === "stopped" ||
                        item.status === "unknown") && (
                        <Button
                          variant="secondary"
                          onClick={() => queue.retry(item.key)}
                          data-testid="upload-row-retry"
                        >
                          Retry
                        </Button>
                      )}
                      {canStop(item.status) && (
                        <Button
                          variant="secondary"
                          onClick={() => queue.stop(item.key)}
                          data-testid="upload-row-stop"
                        >
                          Stop
                        </Button>
                      )}
                      {item.status === "ready" && item.photo && !item.claimed && (
                        <Button
                          variant="secondary"
                          onClick={() => onOpenPhoto(item.photo!.id)}
                          data-testid="upload-row-open"
                        >
                          Open
                        </Button>
                      )}
                      {isFinished(item.status) && item.status !== "ready" && (
                        <Button
                          variant="quiet"
                          onClick={() => queue.remove(item.key)}
                          data-testid="upload-row-remove"
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
