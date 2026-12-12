import { Link } from "react-router-dom";
import { ArrowLeft, Clock, Lock, ShieldCheck } from "lucide-react";
import { RichText } from "@ambros/rich-text";
import { LastUpdated } from "../components/LastUpdated";
import { lastUpdatedLabel, type PublicSiteSettings } from "../lib/siteSettings";
import { usePageTitle } from "../lib/pageTitle";

export function PrivacyPage({ siteSettings }: { siteSettings: PublicSiteSettings }) {
  usePageTitle("Privacy policy");
  return (
    <div className="page-top pb-10 sm:pb-16">
      <div className="ambros-wrap">
        <div className="max-w-4xl space-y-8">
          <div className="space-y-3 border-b border-line pb-8">
            <p
              className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--red-ink)" }}
            >
              Legal &amp; privacy
            </p>
            <h1 className="ambros-display m-0 text-[clamp(2.3rem,5.4vw,4.2rem)] font-bold uppercase leading-[0.94] text-ink">
              Privacy policy.
            </h1>
            <p className="m-0 max-w-[60ch] text-[17px] leading-[1.6] text-ink-2">
              Plain-English notice explaining how Ambros Inc. protects applicant information and
              wholesale inquiries.
            </p>
            {/* The page shows two texts: the newest change of either is the page's date. */}
            <LastUpdated
              label={lastUpdatedLabel(
                siteSettings.privacy_updated_at,
                siteSettings.applicant_privacy_notice_updated_at,
              )}
              testId="privacy-updated"
            />
          </div>

          <section
            aria-labelledby="applicant-data-notice-heading"
            className="rounded-[10px] border border-line bg-paper-2 p-6 sm:p-8 space-y-5"
          >
            <div className="space-y-2">
              <h2
                id="applicant-data-notice-heading"
                className="ambros-display m-0 inline-flex items-center gap-2 text-[20px] font-bold uppercase tracking-[0.06em] text-ink"
              >
                <ShieldCheck
                  className="h-5 w-5"
                  style={{ color: "var(--red-ink)" }}
                  aria-hidden="true"
                />
                <span>Applicant privacy &amp; retention notice</span>
              </h2>
              <RichText
                markdown={siteSettings.applicant_privacy_notice}
                preset="body"
                className="rich-text text-[15.5px] leading-[1.65] text-ink"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-[10px] border border-line bg-mat p-4 space-y-1.5">
                <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-[0.12em] text-ink">
                  <Lock className="h-4 w-4 text-red-ink" aria-hidden="true" />
                  <span>Encryption &amp; HR-Only Access</span>
                </p>
                <p className="m-0 text-[14px] leading-[1.55] text-ink-2">
                  Contact details and application answers are encrypted at rest and accessible only
                  to authorized Human Resources personnel with multi-factor authentication. Online
                  applications never ask for Social Security numbers, dates of birth, or government
                  ID numbers.
                </p>
              </div>

              <div className="rounded-[10px] border border-line bg-mat p-4 space-y-1.5">
                <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-[0.12em] text-ink">
                  <Clock className="h-4 w-4 text-red-ink" aria-hidden="true" />
                  <span>12 months after the decision, then deleted</span>
                </p>
                <p
                  className="m-0 text-[14px] leading-[1.55] text-ink-2"
                  data-testid="privacy-applicant-retention"
                >
                  We keep each application for 12 months after our hiring decision. If there's no
                  decision on it, we keep it for 12 months after you applied, or, if the job posting
                  closes before then, for 12 months after it closes (29 CFR 1602.14). Then it's
                  deleted automatically. We keep it longer only while a legal hold requires it.
                </p>
              </div>
            </div>

            <div className="rounded-[10px] border border-line bg-mat p-4 space-y-1.5">
              <h3 className="ambros-display m-0 text-[13px] font-bold uppercase tracking-[0.12em] text-ink">
                Preview vs. Production Environments
              </h3>
              <p className="m-0 text-[14px] leading-[1.55] text-ink-2">
                When viewing a preview environment, test submissions are isolated from production
                hiring records, send no applicant personal details by email, and are purged
                automatically. For questions or data requests, contact our team through the{" "}
                <Link
                  to="/contact?door=general#inquiry-form"
                  className="font-semibold text-ink underline"
                >
                  General inquiry desk
                </Link>
                .
              </p>
            </div>
          </section>

          <RichText
            markdown={siteSettings.privacy_markdown}
            preset="full"
            className="rich-text rounded-[10px] border border-line bg-mat p-6 text-[15.5px] leading-[1.65] text-ink"
            data-testid="privacy-body"
          />

          <div className="flex flex-wrap gap-3 pt-2">
            <Link to="/careers" className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]">
              <span>Explore careers</span>
            </Link>
            <Link to="/" className="ambros-btn ambros-btn--line h-[44px] px-5 text-[14px]">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Return to home</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
