import type { ReactNode } from "react";
import { RichText } from "@ambros/rich-text";
import { LastUpdated } from "../components/LastUpdated";
import { lastUpdatedLabel, type PublicSiteSettings } from "../lib/siteSettings";
import { usePageTitle } from "../lib/pageTitle";

interface SubpageShellProps {
  eyebrow: string;
  title: string;
  summary: string;
  children?: ReactNode;
}

function SubpageShell({ eyebrow, title, summary, children }: SubpageShellProps) {
  usePageTitle(title);
  return (
    <div className="page-top pb-10 sm:pb-16">
      <div className="ambros-wrap">
        <div className="flex max-w-4xl flex-col gap-6">
          <div className="flex flex-col gap-3 border-b border-line pb-8">
            <p
              className="ambros-display flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--red-ink)" }}
            >
              <span
                className="inline-block h-[2px] w-4 shrink-0"
                style={{ backgroundColor: "var(--red-ink)" }}
                aria-hidden="true"
              />
              <span>{eyebrow}</span>
            </p>
            <h1 className="ambros-display text-[clamp(2.3rem,5.4vw,4.2rem)] font-bold uppercase leading-[0.94] text-ink">
              {title}.
            </h1>
            <p className="max-w-[58ch] text-[17px] leading-[1.6] text-ink-2">{summary}</p>
          </div>

          {children}
        </div>
      </div>
    </div>
  );
}

export function TermsPage({ siteSettings }: { siteSettings: PublicSiteSettings }) {
  return (
    <SubpageShell
      eyebrow="Legal & Responsible Marketing"
      title="Terms of Use"
      summary={siteSettings.responsible_drinking_notice}
    >
      <LastUpdated label={lastUpdatedLabel(siteSettings.terms_updated_at)} testId="terms-updated" />
      <RichText
        markdown={siteSettings.terms_markdown}
        preset="full"
        className="rich-text rounded-[10px] border border-line bg-mat p-6 text-[15.5px] leading-[1.65] text-ink"
        data-testid="terms-body"
      />
    </SubpageShell>
  );
}
