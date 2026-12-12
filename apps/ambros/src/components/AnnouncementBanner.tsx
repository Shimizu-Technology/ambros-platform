import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import {
  fetchPublicAnnouncements,
  isAnnouncementCurrentlyLive,
  isSafeAnnouncementHttpsUrl,
  isSafeAnnouncementRelativePath,
  type PublicAnnouncement,
} from "../lib/oceania";

const EMPTY_ANNOUNCEMENTS: PublicAnnouncement[] = [];

/** The title as one sentence: "Ambros Inc." stays as it is instead of becoming "Inc..". */
function announcementTitleSentence(title: string): string {
  const trimmed = title.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

interface AnnouncementBannerProps {
  apiBaseUrl?: string;
  branchSlug?: string | null;
  skipRemoteFetch?: boolean;
  initialAnnouncements?: PublicAnnouncement[];
  /**
   * Called after the visitor dismisses the notice. The close button leaves the page with it, so
   * the layout uses this to move focus somewhere sensible instead of dropping it on <body>.
   */
  onDismissed?: () => void;
}

export function AnnouncementBanner({
  apiBaseUrl,
  branchSlug = null,
  skipRemoteFetch = false,
  initialAnnouncements = EMPTY_ANNOUNCEMENTS,
  onDismissed,
}: AnnouncementBannerProps) {
  const [announcements, setAnnouncements] = useState<PublicAnnouncement[]>(() =>
    initialAnnouncements.filter((item) => isAnnouncementCurrentlyLive(item)),
  );
  const [dismissedIds, setDismissedIds] = useState<number[]>([]);

  useEffect(() => {
    if (skipRemoteFetch) {
      setAnnouncements(initialAnnouncements.filter((item) => isAnnouncementCurrentlyLive(item)));
      return;
    }

    const controller = new AbortController();
    let active = true;

    void fetchPublicAnnouncements({
      branchSlug,
      baseUrl: apiBaseUrl,
      signal: controller.signal,
    }).then((liveItems) => {
      if (active) {
        setAnnouncements(liveItems);
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, branchSlug, skipRemoteFetch, initialAnnouncements]);

  const visibleAnnouncements = announcements.filter(
    (item) => !dismissedIds.includes(item.id) && isAnnouncementCurrentlyLive(item),
  );

  if (visibleAnnouncements.length === 0) {
    return null;
  }

  const primary = visibleAnnouncements[0]!;
  const kicker = primary.branch_name ? `${primary.branch_name} notice` : "Island notice";

  // v4: a quiet paper band with a hairline rule, never a full-bleed crimson strip. One line on
  // desktop; at most two lines plus the close button on a 390px phone.
  return (
    <div
      role="region"
      aria-label="Service announcement"
      data-testid="live-announcement-banner"
      className="notice"
    >
      <div className="wrap notice-in">
        <p className="notice-text">
          <span className="notice-kicker">{kicker}</span>{" "}
          <strong>{announcementTitleSentence(primary.title)}</strong>{" "}
          <span className="notice-body">{primary.body}</span>
        </p>
        {/* The link sits outside the clamped text so a long notice never clips or hides it. */}
        {primary.cta_url ? (
          isSafeAnnouncementRelativePath(primary.cta_url) ? (
            <Link to={primary.cta_url} className="notice-link notice-cta">
              {primary.cta_label || "Learn more"}
            </Link>
          ) : isSafeAnnouncementHttpsUrl(primary.cta_url) ? (
            <a
              href={primary.cta_url}
              target="_blank"
              rel="noopener noreferrer"
              className="notice-link notice-cta"
            >
              {primary.cta_label || "Learn more"}
              <span aria-hidden="true"> ↗</span>
            </a>
          ) : null
        ) : null}
        <button
          type="button"
          onClick={() => {
            setDismissedIds((prev) => [...prev, primary.id]);
            // Another notice takes this one's place, and focus stays on its close button. Only
            // when the last notice goes does focus need somewhere else to land.
            if (visibleAnnouncements.length <= 1) onDismissed?.();
          }}
          aria-label="Dismiss announcement"
          className="notice-close"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
