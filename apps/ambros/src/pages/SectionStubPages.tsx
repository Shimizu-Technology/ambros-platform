import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { HeritageRoadTimeline } from "../components/HeritageRoadTimeline";
import type { PublicSiteSettings } from "../lib/siteSettings";

interface SubpageShellProps {
  eyebrow: string;
  title: string;
  summary: string;
  children?: React.ReactNode;
}

/**
 * Shared subpage wrapper enforcing a consistent top gap below the sticky header (UI-08)
 * across every route stub until sibling Phase 1 modules mount full features.
 */
function SubpageShell({ eyebrow, title, summary, children }: SubpageShellProps) {
  return (
    <div className="bg-white py-10 sm:py-16">
      <div className="ambros-wrap">
        <div className="max-w-4xl space-y-6">
          <div className="space-y-3 border-b border-[#e4e2dd] pb-8">
            <p
              className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              {eyebrow}
            </p>
            <h1 className="ambros-display m-0 text-[clamp(2.3rem,5.4vw,4.2rem)] font-bold uppercase leading-[0.94] text-[#121212]">
              {title}
              <span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h1>
            <p className="m-0 max-w-[58ch] text-[17px] leading-[1.6] text-[#5f5c57]">{summary}</p>
          </div>

          {children}

          <div className="pt-4">
            <Link to="/" className="ambros-btn ambros-btn--line">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Return to Home</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AboutStubPage({
  apiBaseUrl,
  skipRemoteFetch,
  reducedMotionOverride,
}: {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  reducedMotionOverride?: boolean;
} = {}) {
  return (
    <SubpageShell
      eyebrow="Our Heritage · Est. 1949"
      title="Generations Serving Oceania"
      summary="From 500 cases in East Hagåtña in 1949 to a 60,000 sq ft Harmon headquarters and four Pacific island companies today. Follow the Ambros Inc. delivery route across Guam and Oceania."
    >
      <HeritageRoadTimeline
        apiBaseUrl={apiBaseUrl}
        skipRemoteFetch={skipRemoteFetch}
        reducedMotionOverride={reducedMotionOverride}
        headingLevel="h2"
      />
    </SubpageShell>
  );
}

export function BrandsStubPage() {
  return (
    <SubpageShell
      eyebrow="Our Portfolio · 7 Divisions · 97 Brands"
      title="From Budweiser to Ziploc"
      summary="Searchable seven-division wholesale portfolio with territory filters and co-signed 21+ age-gate controls for regulated beverage and corporate tobacco listings ships in the next Phase 1 module."
    />
  );
}

export function OceaniaStubPage() {
  return (
    <SubpageShell
      eyebrow="Oceania Network"
      title="Four Island Hubs"
      summary="Dedicated island hubs for Ambros Inc. (Guam HQ), MarPac Inc. (Saipan), Shimbros International (Palau), and South Pacific Distributors (American Samoa), with live local clocks and warehouse hours, ship in the next Phase 1 module."
    />
  );
}

const CONTACT_DOOR_LABELS: Record<string, string> = {
  new_account: "Become a Customer (Wholesale Account)",
  bulk_event: "Bulk Order & Event Delivery",
  sponsorship: "Community & Event Sponsorship",
  brand_partner: "Brand & Supplier Partnerships",
  general: "General Inquiry",
};

export function ContactStubPage() {
  const [searchParams] = useSearchParams();
  const door = searchParams.get("door") ?? "new_account";
  const doorLabel = CONTACT_DOOR_LABELS[door] ?? CONTACT_DOOR_LABELS.general;

  return (
    <SubpageShell
      eyebrow="Contact · 5-Door Routing"
      title="Contact Ambros Inc"
      summary="Routed wholesale, event, sponsorship, brand partner, and general inquiry forms ship in the next Phase 1 module."
    >
      <div className="rounded-[2px] border-l-4 border-[#e22526] bg-[#f6f5f2] p-5">
        <p className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
          Selected Inquiry Path
        </p>
        <p className="m-0 mt-1 text-[17px] font-semibold text-[#121212]">{doorLabel}</p>
      </div>
    </SubpageShell>
  );
}

export function TermsPage({ siteSettings }: { siteSettings: PublicSiteSettings }) {
  return (
    <SubpageShell
      eyebrow="Legal & Responsible Marketing"
      title="Terms of Use"
      summary={siteSettings.responsible_drinking_notice}
    >
      <div className="whitespace-pre-line rounded-[2px] border border-[#e4e2dd] bg-white p-6 text-[15.5px] leading-[1.65] text-[#2a2927]">
        {siteSettings.terms_markdown}
      </div>
    </SubpageShell>
  );
}
