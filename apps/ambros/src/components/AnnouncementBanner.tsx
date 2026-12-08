import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Megaphone, X } from "lucide-react";
import {
  fetchPublicAnnouncements,
  isAnnouncementCurrentlyLive,
  isSafeAnnouncementHttpsUrl,
  isSafeAnnouncementRelativePath,
  type PublicAnnouncement,
} from "../lib/oceania";

const EMPTY_ANNOUNCEMENTS: PublicAnnouncement[] = [];

interface AnnouncementBannerProps {
  apiBaseUrl?: string;
  branchSlug?: string | null;
  skipRemoteFetch?: boolean;
  initialAnnouncements?: PublicAnnouncement[];
}

export function AnnouncementBanner({
  apiBaseUrl,
  branchSlug = null,
  skipRemoteFetch = false,
  initialAnnouncements = EMPTY_ANNOUNCEMENTS,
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
  const isUrgentAlert = /typhoon|storm|closed|closure|emergency|cutoff/i.test(
    `${primary.title} ${primary.body}`,
  );

  return (
    <div
      role="region"
      aria-label="Service announcement"
      data-testid="live-announcement-banner"
      className={
        isUrgentAlert
          ? "border-b border-white/15 bg-[#e22526] text-white"
          : "border-b border-white/10 bg-[#1d1d1c] text-[#e8e6e1]"
      }
    >
      <div className="ambros-wrap flex items-start justify-between gap-3 py-2.5 sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
          <Megaphone
            className={`mt-0.5 h-4 w-4 shrink-0 sm:mt-0 ${
              isUrgentAlert ? "text-white" : "text-[#e22526]"
            }`}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 text-[13.5px] leading-[1.45]">
            <span className="ambros-display mr-2 inline-block text-[12px] font-semibold uppercase tracking-[0.14em] text-white/95">
              {primary.branch_name ? `${primary.branch_name}` : "Oceania Notice"}
            </span>
            <strong className="font-semibold text-white">{primary.title}:</strong>{" "}
            <span className="text-white/95">{primary.body}</span>
            {primary.cta_url &&
              (isSafeAnnouncementRelativePath(primary.cta_url) ? (
                <Link
                  to={primary.cta_url}
                  className="ml-2 inline-flex items-center gap-1 font-semibold text-white underline underline-offset-4 hover:text-white/90"
                >
                  <span>{primary.cta_label || "Learn more"}</span>
                </Link>
              ) : isSafeAnnouncementHttpsUrl(primary.cta_url) ? (
                <a
                  href={primary.cta_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-2 inline-flex items-center gap-1 font-semibold text-white underline underline-offset-4 hover:text-white/90"
                >
                  <span>{primary.cta_label || "Learn more"}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ) : null)}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setDismissedIds((prev) => [...prev, primary.id])}
          aria-label="Dismiss announcement"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-white/30 bg-transparent text-white hover:bg-white/15"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
