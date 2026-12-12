import { Scale } from "lucide-react";
import type { PublicSiteSettings } from "../lib/siteSettings";

/**
 * The equal opportunity statement and how to ask for an accommodation (LC-18), from the Legal pages
 * screen. On the Careers page and on every job's application.
 */
export function EqualOpportunityNotice({
  siteSettings,
  compact = false,
}: {
  siteSettings: Pick<PublicSiteSettings, "eeo_statement" | "accommodation_contact">;
  compact?: boolean;
}) {
  const statement = siteSettings.eeo_statement?.trim();
  const contact = siteSettings.accommodation_contact?.trim();
  if (!statement) return null;
  const text = compact ? "text-[13.5px] leading-[1.55]" : "text-[15px] leading-[1.6]";
  return (
    <div className="space-y-1.5" data-testid="careers-eeo-notice">
      <p
        className={`ambros-display m-0 inline-flex items-center gap-1.5 font-bold uppercase text-ink ${
          compact ? "text-[12.5px] tracking-[0.12em]" : "text-[15px] tracking-[0.14em]"
        }`}
      >
        <Scale className="h-4 w-4" style={{ color: "var(--red-ink)" }} aria-hidden="true" />
        <span>Equal opportunity employer</span>
      </p>
      <p className={`m-0 text-ink-2 ${text}`}>{statement}</p>
      {contact && (
        <p className={`m-0 text-ink-2 ${text}`} data-testid="careers-accommodation-contact">
          <span className="font-semibold text-ink">To ask for an accommodation:</span> {contact}
        </p>
      )}
    </div>
  );
}
