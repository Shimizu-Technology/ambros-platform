import { useState } from "react";
import type { PublicMediaAsset } from "../lib/siteSettings";

export interface BrandPlateProps {
  name: string;
  logo?: PublicMediaAsset | null;
  /** "hero" on the brand's own page, "card" in the related-brands row. */
  size?: "hero" | "card";
  /** The hero logo is the page's largest image, so the browser fetches it first. */
  priority?: boolean;
  testId?: string;
}

/** With no usable logo the adjacent heading or card name stands on its own. */
export function BrandPlate({
  name,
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

  return null;
}
