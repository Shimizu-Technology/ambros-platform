/**
 * Fixed site photos that are not admin slots (the brands-door warehouse band and the team
 * band) plus the built-in hero photo used for the prerendered, no-JS settled hero. Files live
 * in the public media bucket (never in this repo); production points VITE_MEDIA_BASE_URL at
 * its own CDN after `cms:promote_content` syncs the same object keys.
 */
export const DEFAULT_MEDIA_BASE_URL =
  "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com";

export function getMediaBaseUrl(): string {
  const configured = import.meta.env.VITE_MEDIA_BASE_URL;
  const base =
    typeof configured === "string" && configured.trim().length > 0
      ? configured.trim()
      : DEFAULT_MEDIA_BASE_URL;
  return base.replace(/\/+$/, "");
}

export function mediaUrl(objectKey: string): string {
  return `${getMediaBaseUrl()}/${objectKey.replace(/^\/+/, "")}`;
}

export interface SitePhoto {
  objectKey: string;
  alt: string;
  width: number;
  height: number;
}

export const HERO_PHOTO: SitePhoto = {
  objectKey: "poc-v1/ambros-archive/ambros-front.jpg",
  alt: "The red Ambros headquarters in Harmon, Guam, with the Ambros crest on its wall",
  width: 2000,
  height: 1496,
};

export const BRANDS_DOOR_PHOTO: SitePhoto = {
  objectKey: "poc-v1/ambros-site/harmon-warehouse-racks.jpg",
  alt: "",
  width: 2000,
  height: 1496,
};

export const TEAM_PHOTO: SitePhoto = {
  objectKey: "poc-v1/ambros-site/ambros-team-harmon.jpg",
  alt: "About fourteen Ambros managers and family members in red Ambros shirts outside the Harmon headquarters",
  width: 2200,
  height: 1441,
};
