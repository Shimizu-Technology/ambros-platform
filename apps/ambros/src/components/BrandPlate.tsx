import "./BrandPlate.css";
import { useState, type ReactNode } from "react";
import type { PublicMediaAsset } from "../lib/siteSettings";

// These square files have a wide mark in the middle and blank space above and below.
// Only let those margins extend beyond the mat. A replacement logo gets the normal fit.
const paddedMarks = new Set([
  "poc-v1/ambros-brands/bombay-sapphire.png",
  "poc-v1/ambros-brands/bread-and-butter.jpg",
  "poc-v1/ambros-brands/budweiser-zero.png",
  "poc-v1/ambros-brands/cottonelle.png",
  "poc-v1/ambros-brands/heritage-bag.png",
  "poc-v1/ambros-brands/kimberly-clark-pro.png",
  "poc-v1/ambros-brands/kleenex.png",
  "poc-v1/ambros-brands/stella-artois.jpg",
]);

export interface BrandPlateProps {
  name: string;
  logo?: PublicMediaAsset | null;
  size?: "hero" | "card";
  /** Replaces the caption name when the name moves onto the paper tile. */
  fallbackCaption?: string;
  children?: ReactNode;
  testId?: string;
}

/** Cards name the brand once, either on paper or below its logo. The hero already has an h1. */
export function BrandPlate({
  name,
  logo,
  size = "hero",
  fallbackCaption,
  children,
  testId,
}: BrandPlateProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = logo?.url && logo.url !== failedUrl ? logo.url : null;
  const hero = size === "hero";
  if (!url && hero) return null;
  const caption = url ? name : fallbackCaption;

  return (
    <>
      <span
        className={`bp bp--${size} ${url ? "bp--logo" : "bp--type"}`}
        data-testid={testId}
        data-plate={url ? "logo" : "name"}
      >
        {url ? (
          <img
            className={logo && paddedMarks.has(logo.object_key) ? "bp-wide" : undefined}
            src={url}
            alt={hero ? logo?.alt_text?.trim() || `${name} logo` : ""}
            decoding="async"
            loading={hero ? "eager" : "lazy"}
            fetchPriority={hero ? "high" : "auto"}
            onError={() => setFailedUrl(url)}
          />
        ) : (
          <span className="logo-wordmark">{name}</span>
        )}
      </span>
      {!hero && (caption || children) && (
        <span className="logo-name">
          {caption && <span>{caption}</span>}
          {children}
        </span>
      )}
    </>
  );
}
