import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Briefcase,
  Clock,
  Download,
  Globe,
  Mail,
  MapPin,
  Megaphone,
  Package,
  Phone,
  ShieldCheck,
} from "lucide-react";
import { fetchPublicBrands, isPlaceholderBrandSummary, type PublicBrandItem } from "../lib/brands";
import { INQUIRY_DOORS } from "../lib/inquiries";
import {
  EMPLOYMENT_TYPE_LABELS,
  fetchPublicJobs,
  resolveJobPdfHref,
  type PublicJobSummary,
} from "../lib/careers";
import {
  BRANCH_HOURS_UNAVAILABLE_MESSAGE,
  OCEANIA_HUB_LINKS,
  fetchPublicBranch,
  formatBranchLocalClock,
  isSafeAnnouncementHttpsUrl,
  normalizeHoursRows,
  type HoursRow,
  type PublicBranch,
} from "../lib/oceania";
import { DEFAULT_SITE_SETTINGS, type PublicSiteSettings } from "../lib/siteSettings";
import { ArchivalMediaFrame, inferMediaFraming } from "../components/ArchivalMediaFrame";
import { usePageTitle } from "../lib/pageTitle";
import { useAgeGate } from "../lib/useAgeGate";
import { ChipRow } from "../components/ChipRow";
import { AmbrosCrestMark } from "../components/BrandMarks";

const BRANCH_HUB_LOCKOUT_LINKS = [
  { label: "Browse Open Portfolio", href: "/brands?category=non-alcoholic" },
];

/** Plain place names for the hub kicker (never an IANA time zone ID). */
const HUB_PLACE_LABELS: Record<string, string> = {
  "guam-hq": "Tamuning, Guam · Headquarters",
  "saipan-marpac": "Saipan, CNMI",
  "palau-shimbros": "Koror, Palau",
  "american-samoa-sopac": "Pago Pago, American Samoa",
};

interface BranchHubPageProps {
  siteSettings?: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBranch?: PublicBranch | null;
  initialBrands?: PublicBrandItem[];
  initialJobs?: PublicJobSummary[];
}

type BranchJobsState =
  | { status: "loading" }
  | { status: "ready"; jobs: PublicJobSummary[] }
  | { status: "error"; message: string };

type BranchState =
  | { status: "loading" }
  | { status: "ready"; branch: PublicBranch }
  | { status: "not_found" }
  | { status: "error"; message: string };

/** One hours column: a hairline section, not a boxed card (shape rule). */
function ScheduleSection({ title, rows }: { title: string; rows: HoursRow[] }) {
  return (
    <div className="hair-section space-y-3" data-testid="branch-hours-section">
      <h3 className="ambros-display m-0 text-[15px] font-bold uppercase tracking-[0.12em] text-ink">
        {title}
      </h3>
      {rows.length === 0 ? (
        <p className="m-0 text-[14.5px] text-ink-2">
          Call this island desk for current operating hours.
        </p>
      ) : (
        <dl className="m-0 divide-y divide-line text-[14.5px]">
          {rows.map((row, index) => (
            <div
              key={`${row.days}-${index}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
            >
              <dt className="font-semibold text-ink">{row.days}</dt>
              <dd className="m-0 tabular-nums text-ink-2">{row.hours}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export function BranchHubPage({
  siteSettings = DEFAULT_SITE_SETTINGS,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialBranch,
  initialBrands,
  initialJobs,
}: BranchHubPageProps) {
  const navigate = useNavigate();
  const { slug = "" } = useParams<{ slug: string }>();
  const normalizedSlug = slug.trim().toLowerCase();

  const [state, setState] = useState<BranchState>(() => {
    if (initialBranch) {
      return { status: "ready", branch: initialBranch };
    }
    if (initialBranch === null) {
      return { status: "not_found" };
    }
    if (skipRemoteFetch) {
      return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
    }
    return { status: "loading" };
  });
  const [retryCount, setRetryCount] = useState(0);
  const [jobsState, setJobsState] = useState<BranchJobsState>(() => {
    if (initialJobs) return { status: "ready", jobs: initialJobs };
    if (skipRemoteFetch) return { status: "ready", jobs: [] };
    return { status: "loading" };
  });
  const [jobsRetryCount, setJobsRetryCount] = useState(0);
  const [now, setNow] = useState<Date>(() => new Date());

  // Territory-tagged brands state
  const [territoryBrands, setTerritoryBrands] = useState<PublicBrandItem[]>(initialBrands ?? []);
  const [brandsLoading, setBrandsLoading] = useState(!initialBrands && !skipRemoteFetch);
  const [brandsError, setBrandsError] = useState<string | null>(null);
  const [brandsAttempt, setBrandsAttempt] = useState(0);

  const [pendingGateBrandSlug, setPendingGateBrandSlug] = useState<string | null>(null);
  const { ageGateState } = useAgeGate({
    active: pendingGateBrandSlug !== null,
    copyVersion: siteSettings.age_gate_copy_version,
    subtitle: "You must be 21 or older to view regulated alcohol brands.",
    lockoutLinks: BRANCH_HUB_LOCKOUT_LINKS,
    onPassed: () => {
      if (pendingGateBrandSlug) {
        const targetSlug = pendingGateBrandSlug;
        setPendingGateBrandSlug(null);
        navigate(`/brands/${targetSlug}`);
      }
    },
    onLocked: () => {
      setPendingGateBrandSlug(null);
    },
  });

  useEffect(() => {
    if (initialBrands) {
      setTerritoryBrands(initialBrands);
      setBrandsLoading(false);
      setBrandsError(null);
      return;
    }
    if (skipRemoteFetch || !normalizedSlug) {
      setBrandsLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setBrandsLoading(true);
    setBrandsError(null);

    void fetchPublicBrands({ territory: normalizedSlug }, apiBaseUrl, controller.signal).then(
      (result) => {
        if (!active) return;
        if (result.status === "ok") {
          setTerritoryBrands(
            result.brands.filter(
              (b) => !b.is_tobacco_corporate_only && b.category_slug !== "tobacco",
            ),
          );
        } else {
          setBrandsError(result.message);
        }
        setBrandsLoading(false);
      },
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [normalizedSlug, apiBaseUrl, skipRemoteFetch, initialBrands, brandsAttempt]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (skipRemoteFetch) {
      if (initialBranch) {
        setState({ status: "ready", branch: initialBranch });
      } else if (initialBranch === null) {
        setState({ status: "not_found" });
      } else {
        setState({ status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE });
      }
      return;
    }

    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void fetchPublicBranch(normalizedSlug, apiBaseUrl, controller.signal).then((result) => {
      if (!active) return;
      if (result.status === "ok") {
        setState({ status: "ready", branch: result.branch });
      } else if (result.status === "not_found") {
        setState({ status: "not_found" });
      } else {
        setState({ status: "error", message: result.message });
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [normalizedSlug, apiBaseUrl, skipRemoteFetch, initialBranch, retryCount]);

  useEffect(() => {
    if (initialJobs) {
      setJobsState({ status: "ready", jobs: initialJobs });
      return;
    }
    if (skipRemoteFetch || state.status !== "ready") {
      if (skipRemoteFetch) {
        setJobsState({ status: "ready", jobs: [] });
      }
      return;
    }

    const controller = new AbortController();
    let active = true;
    setJobsState({ status: "loading" });

    void fetchPublicJobs({
      branchSlug: state.branch.slug,
      baseUrl: apiBaseUrl,
      signal: controller.signal,
    }).then((result) => {
      if (!active) return;
      if (result.status === "ok") {
        setJobsState({ status: "ready", jobs: result.jobs });
      } else {
        setJobsState({ status: "error", message: result.message });
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    apiBaseUrl,
    skipRemoteFetch,
    initialJobs,
    state.status,
    state.status === "ready" ? state.branch.slug : "",
    jobsRetryCount,
  ]);

  usePageTitle(
    state.status === "ready"
      ? state.branch.name
      : state.status === "not_found"
        ? "Island company not found"
        : "Island company",
  );

  if (state.status === "loading") {
    return (
      <div className="page-top pb-12 sm:pb-16" aria-busy="true" data-testid="branch-loading-state">
        <div className="ambros-wrap max-w-4xl space-y-4">
          <p className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.16em] text-ink-2">
            Loading island company…
          </p>
          <div className="h-10 w-2/3 animate-pulse rounded-[2px] bg-paper-2" />
          <div className="h-32 w-full animate-pulse rounded-[2px] bg-paper-2" />
        </div>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="page-top pb-12 sm:pb-16" data-testid="branch-error-state">
        <div className="ambros-wrap max-w-2xl space-y-5">
          <div className="space-y-4">
            <h1 className="ambros-display m-0 text-[clamp(1.8rem,4vw,2.6rem)] font-bold uppercase leading-[0.98] text-ink">
              {state.message}
            </h1>
            <p className="m-0 text-[15.5px] leading-[1.6] text-ink-2">
              We could not load this island company&apos;s profile and hours right now.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setRetryCount((count) => count + 1)}
                className="ambros-btn ambros-btn--red h-[42px] px-5 text-[14px]"
              >
                Retry
              </button>
              <Link to="/oceania" className="ambros-btn ambros-btn--line h-[44px] px-4 text-[14px]">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>All island companies</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (state.status === "not_found") {
    return (
      <div className="page-top pb-12 sm:pb-16" data-testid="branch-not-found-state">
        <div className="ambros-wrap max-w-3xl space-y-6">
          <div className="space-y-3 border-b border-line pb-6">
            <p
              className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--red-ink)" }}
            >
              Island companies
            </p>
            <h1 className="ambros-display m-0 text-[clamp(2.2rem,5vw,3.6rem)] font-bold uppercase leading-[0.95] text-ink">
              Island company not found.
            </h1>
            <p className="m-0 text-[16.5px] leading-[1.6] text-ink-2">
              That link doesn&rsquo;t match one of our island companies. We are four island
              companies across the Pacific: Guam, Saipan, Palau and American Samoa.
            </p>
          </div>

          <ChipRow label="Island companies" testId="not-found-hub-links">
            {OCEANIA_HUB_LINKS.map((hub) => (
              <Link
                key={hub.slug}
                to={`/oceania/${hub.slug}`}
                className="inline-flex items-center gap-2 rounded-[10px] border border-line bg-paper-2 px-4 text-[15px] font-semibold text-ink no-underline hover:border-ink"
              >
                <span>{hub.label}</span>
                <ArrowRight className="h-4 w-4 text-red-ink" aria-hidden="true" />
              </Link>
            ))}
          </ChipRow>

          <Link to="/oceania" className="ambros-btn ambros-btn--red">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>See all island companies</span>
          </Link>
        </div>
      </div>
    );
  }

  const { branch } = state;
  const clock = formatBranchLocalClock(branch.timezone, now);
  const warehouseRows = normalizeHoursRows(branch.hours_json?.warehouse);
  const officeRows = normalizeHoursRows(branch.hours_json?.office);
  const announcements = Array.isArray(branch.announcements) ? branch.announcements : [];
  const serviceMarkets = Array.isArray(branch.service_markets) ? branch.service_markets : [];
  const safeMapUrl =
    branch.map_url && isSafeAnnouncementHttpsUrl(branch.map_url) ? branch.map_url : null;
  const safeExternalUrl =
    branch.external_consumer_url && isSafeAnnouncementHttpsUrl(branch.external_consumer_url)
      ? branch.external_consumer_url
      : null;
  const heroFraming = branch.hero_media?.url
    ? inferMediaFraming(branch.hero_media.object_key ?? branch.hero_media.url)
    : null;
  const heroIsPhoto = heroFraming?.presentation === "photo";
  // Guam HQ is Ambros itself: its tile is the square vector crest (as on the homepage), never
  // an uploaded wordmark squeezed into a 72px square. Other hubs use their crest, falling back
  // to the hero logo when a hub has no separate crest.
  const useAmbrosCrest = branch.slug === "guam-hq";
  const crestUrl = useAmbrosCrest
    ? null
    : (branch.crest_media?.url ??
      (!heroIsPhoto && branch.hero_media?.url ? branch.hero_media.url : null));
  const crestAlt =
    (branch.crest_media?.url ? branch.crest_media.alt_text : branch.hero_media?.alt_text) ||
    `${branch.name} crest`;
  const hubPlace = HUB_PLACE_LABELS[branch.slug] ?? branch.territory_code;

  return (
    <div data-testid={`branch-hub-${branch.slug}`}>
      {/* Header Band */}
      <section className="page-band text-ink">
        <div className="ambros-wrap space-y-6">
          <Link to="/oceania" className="back-link">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All island companies</span>
          </Link>

          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                {useAmbrosCrest && (
                  <span className="crest-tile" data-testid="branch-crest-mark">
                    <AmbrosCrestMark className="h-full w-full" />
                  </span>
                )}
                {crestUrl && (
                  <span className="crest-tile">
                    <img
                      src={crestUrl}
                      alt={crestAlt}
                      data-testid="branch-crest-media"
                      loading="lazy"
                      decoding="async"
                    />
                  </span>
                )}
                <span className="ambros-display text-[13px] font-semibold uppercase tracking-[0.16em] text-ink-2">
                  {hubPlace}
                </span>
              </div>
              <h1 className="ambros-display m-0 text-[clamp(2.2rem,5vw,3.9rem)] font-bold uppercase leading-[0.95] text-ink">
                {branch.name}.
              </h1>
              {branch.description && (
                <p className="m-0 max-w-[60ch] text-[16.5px] leading-[1.6] text-ink-2">
                  {branch.description}
                </p>
              )}
            </div>

            {/* Live island time: one friendly zone name, no IANA ID or repeated offset. */}
            <div
              data-testid="branch-live-clock"
              className="shrink-0 border-t border-line pt-4 text-left lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6"
            >
              <p className="ambros-display m-0 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.16em] text-ink-2">
                <Clock
                  className="h-3.5 w-3.5"
                  style={{ color: "var(--red-ink)" }}
                  aria-hidden="true"
                />
                <span>Local time</span>
              </p>
              <p className="m-0 mt-1 text-[26px] font-bold tabular-nums leading-tight text-ink">
                {clock.timeText}
              </p>
              <p className="m-0 mt-0.5 text-[13.5px] text-ink-2">
                {clock.dateText} · {clock.zoneLong}
              </p>
            </div>
          </div>

          {/* Only a real photograph gets a hero slot; a logo is already the crest tile above, so
              there is no empty paper box around it. */}
          {heroIsPhoto && branch.hero_media?.url && (
            <ArchivalMediaFrame
              url={branch.hero_media.url}
              alt={branch.hero_media.alt_text || `${branch.name} facility`}
              objectKey={branch.hero_media.object_key}
              imgTestId="branch-hero-media"
              aspectClassName="aspect-[16/10] sm:aspect-[16/9]"
            />
          )}
        </div>
      </section>

      {/* Main Hub Details */}
      <section className="py-10 sm:py-14">
        <div className="ambros-wrap space-y-10">
          {/* Active Island Announcements */}
          <div className="space-y-3" data-testid="branch-announcements-section">
            <h2 className="ambros-display m-0 text-[18px] font-bold uppercase tracking-[0.12em] text-ink">
              Island service alerts
            </h2>
            {announcements.length === 0 ? (
              <div className="rounded-[10px] border border-line bg-paper-2 px-5 py-4 text-[14.5px] text-ink-2">
                All warehouse and delivery operations are running on their regular schedule. No
                special island alerts are active right now.
              </div>
            ) : (
              <div className="space-y-3">
                {announcements.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[10px] border-l-4 border-red bg-paper-2 p-5 space-y-1.5"
                  >
                    <p className="m-0 flex items-center gap-2 text-[16px] font-bold text-ink">
                      <Megaphone
                        className="h-4 w-4 shrink-0"
                        style={{ color: "var(--red-ink)" }}
                        aria-hidden="true"
                      />
                      <span>{item.title}</span>
                    </p>
                    <p className="m-0 text-[15px] leading-[1.55] text-ink">{item.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hours + Location Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <ScheduleSection title="Warehouse hours" rows={warehouseRows} />
            <ScheduleSection title="Office and sales hours" rows={officeRows} />

            {/* Location & contact: a hairline section like the hours beside it, not a tinted box. */}
            <div className="hair-section space-y-4" data-testid="branch-location-section">
              <h3 className="ambros-display m-0 text-[15px] font-bold uppercase tracking-[0.12em] text-ink">
                Location and local desk
              </h3>
              <dl className="m-0 space-y-3 text-[14.5px] text-ink">
                {branch.address && (
                  <div className="flex items-start gap-2.5">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-ink-2" aria-hidden="true" />
                    <dd className="m-0">{branch.address}</dd>
                  </div>
                )}
                {branch.phone && (
                  <div className="flex items-center gap-2.5">
                    <Phone className="h-4 w-4 shrink-0 text-ink-2" aria-hidden="true" />
                    <dd className="m-0 tabular-nums">{branch.phone}</dd>
                  </div>
                )}
                {branch.contact_email && (
                  <div className="flex items-center gap-2.5">
                    <Mail className="h-4 w-4 shrink-0 text-ink-2" aria-hidden="true" />
                    <dd className="m-0 break-all">{branch.contact_email}</dd>
                  </div>
                )}
              </dl>

              <div className="flex flex-wrap gap-2.5 pt-2">
                {safeMapUrl && (
                  <a
                    href={safeMapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ambros-btn ambros-btn--line h-[40px] px-3.5 text-[13.5px]"
                  >
                    <span>Open map</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
                <Link
                  to={`/contact?door=new_account&branch=${encodeURIComponent(branch.slug)}#inquiry-form`}
                  className="ambros-btn ambros-btn--red h-[40px] px-3.5 text-[13.5px]"
                >
                  <span>Wholesale inquiry</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Routed 5-Door Inquiry Entry pre-selected for this island desk */}
          <div data-testid="branch-contact-desk-section" className="hair-section space-y-5">
            <div className="space-y-1.5">
              <p
                className="ambros-display m-0 text-[12.5px] font-semibold uppercase tracking-[0.16em]"
                style={{ color: "var(--red-ink)" }}
              >
                Contact {branch.name}
              </p>
              <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-ink">
                What can we help with?
              </h2>
              <p className="m-0 max-w-[60ch] text-[14.5px] leading-[1.55] text-ink-2">
                Pick the reason you&rsquo;re writing and your message goes straight to the{" "}
                {branch.name} team.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {INQUIRY_DOORS.map((door) => (
                <Link
                  key={door.kind}
                  to={`/contact?door=${encodeURIComponent(door.kind)}&branch=${encodeURIComponent(branch.slug)}#inquiry-form`}
                  data-testid={`branch-door-link-${door.kind}`}
                  className="ambros-press flex flex-col justify-between gap-2 rounded-[10px] border border-line bg-mat p-4 text-left no-underline transition-colors hover:border-ink"
                >
                  <div className="space-y-1">
                    <p className="ambros-display m-0 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-red-ink">
                      {door.teamLabel}
                    </p>
                    <p className="m-0 text-[15px] font-bold leading-snug text-ink">{door.title}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-ink">
                    <span>Start inquiry</span>
                    <ArrowRight className="h-3.5 w-3.5 text-red-ink" aria-hidden="true" />
                  </span>
                </Link>
              ))}
            </div>
          </div>

          {/* Respectful External Consumer Site Card */}
          {safeExternalUrl && (
            <div
              data-testid="branch-external-consumer-card"
              className="flex flex-col items-start justify-between gap-4 rounded-[10px] border border-ink/20 bg-paper-2 p-6 sm:flex-row sm:items-center"
            >
              <div className="space-y-1">
                <p className="ambros-display m-0 text-[12.5px] font-semibold uppercase tracking-[0.16em] text-ink-2">
                  Local consumer site
                </p>
                <h2 className="ambros-display m-0 text-[22px] font-bold uppercase text-ink">
                  {branch.external_consumer_label || "Visit local consumer site"}
                </h2>
                <p className="m-0 text-[14.5px] text-ink-2">
                  Visit the local consumer website for community updates and local information in
                  this territory.
                </p>
              </div>
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ambros-btn ambros-btn--red shrink-0 h-[44px] px-5 text-[14px]"
              >
                <span>{branch.external_consumer_label || "Visit external site"}</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          )}

          {/* Territory-Tagged Brands Available at This Hub */}
          <div className="space-y-4" data-testid="branch-territory-brands-section">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="space-y-1">
                <p
                  className="ambros-display m-0 inline-flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--red-ink)" }}
                >
                  <Package className="h-4 w-4" aria-hidden="true" />
                  <span>Local brand portfolio</span>
                </p>
                <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-ink">
                  Brands distributed in {branch.name}
                </h2>
              </div>
              <Link
                to={`/brands?territory=${branch.slug}`}
                className="ambros-btn ambros-btn--line h-[40px] px-4 text-[13.5px]"
              >
                <span>Filter full portfolio</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {brandsLoading ? (
              <div
                role="status"
                aria-live="polite"
                aria-busy="true"
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="h-28 animate-pulse rounded-[10px] border border-line bg-paper-2"
                  />
                ))}
              </div>
            ) : brandsError ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-4 rounded-[10px] border border-red/30 bg-paper-2 p-5"
              >
                <p className="m-0 text-[14.5px] font-semibold text-ink">{brandsError}</p>
                <button
                  type="button"
                  onClick={() => setBrandsAttempt((c) => c + 1)}
                  className="ambros-btn ambros-btn--line h-[38px] px-4 text-[13px]"
                >
                  Retry
                </button>
              </div>
            ) : territoryBrands.length === 0 ? (
              <div
                data-testid="branch-brands-empty"
                className="rounded-[10px] border border-line bg-paper-2 px-5 py-5 text-[14.5px] text-ink-2"
              >
                No island-tagged brands are listed yet for this hub. Contact the local desk or
                explore the full brand directory.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {territoryBrands.map((brand) => {
                  const isGatedUnverified = brand.age_gate_21 && ageGateState !== "ok";
                  if (isGatedUnverified) {
                    return (
                      <div
                        key={brand.slug ?? brand.id}
                        data-testid={`branch-brand-gated-${brand.slug ?? brand.id}`}
                        className="flex flex-col justify-between rounded-[10px] border border-ink/20 bg-paper-2 p-4 space-y-3"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.12em] text-ink-2">
                              {brand.category_name}
                            </span>
                            <span className="ambros-display inline-flex items-center gap-1 rounded-full bg-ink px-2 py-0.5 text-[10.5px] font-semibold uppercase text-white">
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              <span>21+</span>
                            </span>
                          </div>
                          <p className="ambros-display m-0 text-[18px] font-bold uppercase text-ink">
                            {brand.name}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (brand.slug) setPendingGateBrandSlug(brand.slug);
                          }}
                          className="ambros-btn ambros-btn--line h-[38px] w-full justify-between px-3 text-[13px]"
                        >
                          <span>21+ — Verify age to view</span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <Link
                      key={brand.slug ?? brand.id}
                      to={brand.slug ? `/brands/${brand.slug}` : "/brands"}
                      data-testid={`branch-brand-open-${brand.slug ?? brand.id}`}
                      className="flex flex-col justify-between rounded-[10px] border border-line bg-mat p-4 text-ink no-underline hover:border-ink space-y-3"
                    >
                      <div className="space-y-1">
                        <span className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.12em] text-ink-2">
                          {brand.category_name}
                        </span>
                        <p className="ambros-display m-0 text-[18px] font-bold uppercase text-ink">
                          {brand.name}
                        </p>
                        {brand.summary && !isPlaceholderBrandSummary(brand.summary) && (
                          <p className="m-0 line-clamp-2 text-[13.5px] text-ink-2">
                            {brand.summary}
                          </p>
                        )}
                      </div>
                      <span className="ambros-display inline-flex items-center gap-1 text-[12.5px] font-semibold uppercase tracking-[0.1em] text-red-ink">
                        <span>View brand</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live Open Positions for This Island Hub */}
          <div className="space-y-4" data-testid="branch-open-jobs-section">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="space-y-1">
                <p
                  className="ambros-display m-0 inline-flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--red-ink)" }}
                >
                  <Briefcase className="h-4 w-4" aria-hidden="true" />
                  <span>Island careers</span>
                </p>
                <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-ink">
                  Open roles at {branch.name}
                </h2>
              </div>
              <Link to={`/careers?branch=${encodeURIComponent(branch.slug)}`} className="back-link">
                <span>All careers</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {jobsState.status === "loading" && (
              <div
                aria-busy="true"
                data-testid="branch-jobs-loading"
                className="grid grid-cols-1 gap-4 md:grid-cols-2"
              >
                <div className="h-36 animate-pulse rounded-[10px] border border-line bg-paper-2" />
                <div className="h-36 animate-pulse rounded-[10px] border border-line bg-paper-2" />
              </div>
            )}

            {jobsState.status === "error" && (
              <div
                role="alert"
                data-testid="branch-jobs-error"
                className="flex flex-wrap items-center justify-between gap-4 rounded-[10px] border border-red/30 bg-paper-2 p-5"
              >
                <p className="m-0 text-[15px] font-semibold text-ink">{jobsState.message}</p>
                <button
                  type="button"
                  onClick={() => setJobsRetryCount((count) => count + 1)}
                  className="ambros-btn ambros-btn--line h-[40px] px-4 text-[13.5px]"
                >
                  Retry
                </button>
              </div>
            )}

            {jobsState.status === "ready" && jobsState.jobs.length === 0 && (
              <div
                data-testid="branch-jobs-empty"
                className="flex flex-col items-start justify-between gap-3 rounded-[10px] border border-line bg-paper-2 p-5 sm:flex-row sm:items-center"
              >
                <p className="m-0 text-[15px] text-ink-2">
                  No open positions are posted here right now. See openings at all four island
                  companies or call the local desk.
                </p>
                <Link
                  to="/careers"
                  className="ambros-btn ambros-btn--line h-[40px] shrink-0 px-4 text-[13.5px]"
                >
                  <span>See all openings</span>
                </Link>
              </div>
            )}

            {jobsState.status === "ready" && jobsState.jobs.length > 0 && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {jobsState.jobs.map((job) => (
                  <article
                    key={job.slug}
                    data-testid={`branch-job-card-${job.slug}`}
                    className="flex flex-col justify-between rounded-[10px] border border-line bg-mat p-5 space-y-4"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="ambros-display rounded-full bg-paper-2 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink">
                          {EMPLOYMENT_TYPE_LABELS[job.employment_type] ?? job.employment_type}
                        </span>
                        {job.department && (
                          <span className="text-[12.5px] text-ink-2">{job.department}</span>
                        )}
                      </div>
                      <h3 className="ambros-display m-0 text-[20px] font-bold uppercase text-ink">
                        {job.title}
                      </h3>
                      <p className="m-0 text-[14px] leading-[1.55] text-ink-2">{job.summary}</p>
                    </div>
                    <div className="flex flex-wrap gap-2.5 pt-1">
                      <Link
                        to={`/careers/${job.slug}/apply`}
                        className="ambros-btn ambros-btn--red h-[40px] px-4 text-[13px]"
                      >
                        <span>Apply online</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                      <a
                        href={resolveJobPdfHref(job, apiBaseUrl)}
                        download={`ambros-application-${job.slug}.pdf`}
                        className="ambros-btn ambros-btn--line h-[40px] px-3.5 text-[13px]"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download PDF</span>
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* FSM / RMI Service Markets served by this hub */}
          {serviceMarkets.length > 0 && (
            <div className="space-y-4">
              <div className="space-y-1">
                <p
                  className="ambros-display m-0 inline-flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--red-ink)" }}
                >
                  <Globe className="h-4 w-4" aria-hidden="true" />
                  <span>Export markets served from this hub</span>
                </p>
                <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-ink">
                  Micronesia &amp; Marshall Islands reach
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {serviceMarkets.map((market) => (
                  <div
                    key={market.slug}
                    className="rounded-[10px] border border-line bg-mat p-4 space-y-1.5"
                  >
                    <p className="ambros-display m-0 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                      {market.region_group === "fsm"
                        ? "Federated States of Micronesia"
                        : "Marshall Islands"}
                    </p>
                    <p className="m-0 text-[16px] font-bold text-ink">{market.name}</p>
                    {market.description && (
                      <p className="m-0 text-[13.5px] leading-[1.5] text-ink-2">
                        {market.description}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
