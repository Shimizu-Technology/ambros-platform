import { useState, type CSSProperties } from "react";
import type { PublicMediaAsset } from "../lib/siteSettings";
import { brandInitials, divisionTone } from "../lib/brandDetail";

export interface BrandPlateProps {
  name: string;
  categorySlug: string;
  categoryName: string;
  logo?: PublicMediaAsset | null;
  /** "hero" on the brand's own page, "card" in the related-brands row. */
  size?: "hero" | "card";
  /** The hero logo is the page's largest image, so the browser fetches it first. */
  priority?: boolean;
  testId?: string;
}

/**
 * One frame for every brand: its logo on a white mat (logos are drawn for light grounds), or,
 * when there is no logo or it fails to load, a typographic mark in the division's tone. Never a
 * broken image or an empty grey box.
 */
export function BrandPlate({
  name,
  categorySlug,
  categoryName,
  logo,
  size = "hero",
  priority = false,
  testId,
}: BrandPlateProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = logo?.url && logo.url !== failedUrl ? logo.url : null;

  if (url) {
    return (
      <div className={`bp bp--${size} bp--logo`} data-testid={testId} data-plate="logo">
        <img
          src={url}
          // In a related-brand card the link text already names the brand, so the logo is decorative.
          alt={size === "card" ? "" : logo?.alt_text?.trim() || `${name} logo`}
          decoding="async"
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          onError={() => setFailedUrl(url)}
        />
      </div>
    );
  }

  const style = { "--bp-tone": divisionTone(categorySlug) } as CSSProperties;
  return (
    // The brand's name is in the heading or card text beside the mark, so the mark is decorative.
    <div
      className={`bp bp--${size} bp--mark`}
      style={style}
      aria-hidden="true"
      data-testid={testId}
      data-plate="mark"
    >
      <span className="bp-frame">
        {size === "hero" ? <span className="bp-division">{categoryName}</span> : null}
        <span className="bp-initials">{brandInitials(name)}</span>
        {size === "hero" ? (
          <>
            <span className="bp-rule" />
            <span className="bp-name">{name}</span>
          </>
        ) : null}
      </span>
    </div>
  );
}
