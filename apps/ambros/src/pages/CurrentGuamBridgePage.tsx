import { Link } from "react-router-dom";
import { ArrowLeft, CalendarDays, Gift, QrCode, ShieldCheck } from "lucide-react";
import { CURRENT_GUAM_PALETTE } from "@ambros/ui-tokens";
import type { PublicSiteSettings } from "../lib/siteSettings";
import { CurrentGuamWordmark } from "../components/BrandMarks";

interface CurrentGuamBridgePageProps {
  siteSettings: PublicSiteSettings;
}

const PHASE_TWO_HIGHLIGHTS = [
  {
    icon: CalendarDays,
    title: "This Week on Guam",
    description:
      "Mobile-first weekend guide featuring curated island events, live nights, and partner happenings.",
  },
  {
    icon: Gift,
    title: "Island Giveaways & Promos",
    description:
      "21+ sweepstakes, community pairings, and official rules with clear Guam participation details.",
  },
  {
    icon: QrCode,
    title: "12-Pack Rewards Preview",
    description:
      "Scan participating packs, earn points, and schedule store pickup across seven Guam locations.",
  },
] as const;

/**
 * Phase 1 open corporate bridge page (Phase Design Note #8):
 * Strictly text + custom SVG Current GUAM wordmark + "21+ · Enjoy responsibly" notice.
 * ZERO alcohol product or consumption imagery.
 */
export function CurrentGuamBridgePage({ siteSettings }: CurrentGuamBridgePageProps) {
  return (
    <div
      data-testid="current-guam-bridge-page"
      className="py-10 sm:py-16"
      style={{ backgroundColor: "var(--ambros-stone)" }}
    >
      <div className="ambros-wrap">
        <div className="mx-auto max-w-4xl space-y-8">
          <div className="rounded-[2px] border border-[#121212]/15 bg-white p-7 sm:p-11 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e4e2dd] pb-6">
              <CurrentGuamWordmark className="h-14 w-auto" tone="dark" />
              <span
                className="ambros-display inline-flex items-center gap-1.5 rounded-[2px] px-3 py-1.5 text-[13px] font-semibold uppercase tracking-[0.14em]"
                style={{
                  backgroundColor: CURRENT_GUAM_PALETTE.mint,
                  color: CURRENT_GUAM_PALETTE.charcoal,
                  border: `1px solid ${CURRENT_GUAM_PALETTE.teal}`,
                }}
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                {siteSettings.responsible_drinking_notice}
              </span>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <p
                  className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  21+ · Enjoy Responsibly
                </p>
                <span className="ambros-display inline-flex items-center rounded-[2px] bg-[#121212] px-2.5 py-0.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-white">
                  Coming Soon
                </span>
              </div>
              <h1 className="ambros-display m-0 text-[clamp(2.2rem,5vw,3.8rem)] font-bold uppercase leading-[0.94] text-[#121212]">
                Current Guam is coming soon
                <span style={{ color: "var(--ambros-crimson)" }}>.</span>
              </h1>
              <p className="m-0 max-w-[62ch] text-[17px] leading-[1.6] text-[#45433f]">
                {siteSettings.current_guam_bridge_copy}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-3">
              {PHASE_TWO_HIGHLIGHTS.map((item) => {
                const Icon = item.icon;
                return (
                  <article
                    key={item.title}
                    className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-5 space-y-2.5"
                  >
                    <Icon
                      className="h-5 w-5"
                      style={{ color: CURRENT_GUAM_PALETTE.charcoal }}
                      aria-hidden="true"
                    />
                    <h2 className="ambros-display m-0 text-[18px] font-bold uppercase tracking-[0.04em] text-[#121212]">
                      {item.title}
                    </h2>
                    <p className="m-0 text-[14.5px] leading-[1.5] text-[#5f5c57]">
                      {item.description}
                    </p>
                  </article>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#e4e2dd] pt-6">
              <Link to="/" className="ambros-btn ambros-btn--line">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to Ambros Inc.</span>
              </Link>
              <div className="flex flex-wrap items-center gap-4 text-[14px] text-[#5f5c57]">
                <Link to="/terms" className="underline underline-offset-4 hover:text-[#121212]">
                  Terms of Use
                </Link>
                <Link to="/privacy" className="underline underline-offset-4 hover:text-[#121212]">
                  Privacy Policy
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
