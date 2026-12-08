import { Link } from "react-router-dom";
import { ArrowLeft, Clock, Lock, ShieldCheck } from "lucide-react";
import type { PublicSiteSettings } from "../lib/siteSettings";

export function PrivacyPage({ siteSettings }: { siteSettings: PublicSiteSettings }) {
  return (
    <div className="bg-white py-10 sm:py-16">
      <div className="ambros-wrap">
        <div className="max-w-4xl space-y-8">
          <div className="space-y-3 border-b border-[#e4e2dd] pb-8">
            <p
              className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              Legal &amp; Privacy
            </p>
            <h1 className="ambros-display m-0 text-[clamp(2.3rem,5.4vw,4.2rem)] font-bold uppercase leading-[0.94] text-[#121212]">
              Privacy Policy<span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h1>
            <p className="m-0 max-w-[60ch] text-[17px] leading-[1.6] text-[#5f5c57]">
              Plain-English notice explaining how Ambros Inc. protects applicant information,
              age-verification cookies, and wholesale inquiries.
            </p>
          </div>

          <section
            aria-labelledby="applicant-data-notice-heading"
            className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 sm:p-8 space-y-5"
          >
            <div className="space-y-2">
              <h2
                id="applicant-data-notice-heading"
                className="ambros-display m-0 inline-flex items-center gap-2 text-[20px] font-bold uppercase tracking-[0.06em] text-[#121212]"
              >
                <ShieldCheck
                  className="h-5 w-5"
                  style={{ color: "var(--ambros-crimson)" }}
                  aria-hidden="true"
                />
                <span>Applicant Privacy &amp; Retention Notice</span>
              </h2>
              <p className="m-0 text-[15.5px] leading-[1.65] text-[#2a2927]">
                {siteSettings.applicant_privacy_notice}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-[2px] border border-[#e4e2dd] bg-white p-4 space-y-1.5">
                <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-[0.12em] text-[#121212]">
                  <Lock className="h-4 w-4 text-[#e22526]" aria-hidden="true" />
                  <span>Encryption &amp; HR-Only Access</span>
                </p>
                <p className="m-0 text-[14px] leading-[1.55] text-[#45433f]">
                  Contact details and application answers are encrypted at rest and accessible only
                  to authorized Human Resources personnel with multi-factor authentication. Online
                  applications never ask for Social Security numbers, dates of birth, or government
                  ID numbers.
                </p>
              </div>

              <div className="rounded-[2px] border border-[#e4e2dd] bg-white p-4 space-y-1.5">
                <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-[0.12em] text-[#121212]">
                  <Clock className="h-4 w-4 text-[#e22526]" aria-hidden="true" />
                  <span>12-Month Automatic Retention Purge</span>
                </p>
                <p className="m-0 text-[14px] leading-[1.55] text-[#45433f]">
                  Employment applications are retained for 12 months in line with federal employment
                  recordkeeping rules (29 CFR 1602.14) and then automatically purged unless an
                  active legal hold requires preservation.
                </p>
              </div>
            </div>

            <div className="rounded-[2px] border border-[#e4e2dd] bg-white p-4 space-y-1.5">
              <h3 className="ambros-display m-0 text-[13px] font-bold uppercase tracking-[0.12em] text-[#121212]">
                Preview vs. Production Environments
              </h3>
              <p className="m-0 text-[14px] leading-[1.55] text-[#45433f]">
                When viewing a preview environment, test submissions are isolated from production
                hiring records, send no applicant personal details by email, and are purged
                automatically. For questions or data requests, contact our team through the{" "}
                <Link to="/contact?door=general" className="font-semibold text-[#121212] underline">
                  General Inquiry desk
                </Link>
                .
              </p>
            </div>
          </section>

          <div className="whitespace-pre-line rounded-[2px] border border-[#e4e2dd] bg-white p-6 text-[15.5px] leading-[1.65] text-[#2a2927]">
            {siteSettings.privacy_markdown}
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <Link to="/careers" className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]">
              <span>Explore Careers</span>
            </Link>
            <Link to="/" className="ambros-btn ambros-btn--line h-[44px] px-5 text-[14px]">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Return to Home</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
