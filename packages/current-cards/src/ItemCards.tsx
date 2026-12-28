import type { ReactNode } from "react";
import { packsTo } from "./copy";
import { itemPhotoClass, type CardPhoto } from "./photo";

/**
 * Current Guam's Rewards item cards, shared by the member app (apps/current) and the admin's
 * "How members will see it" preview (apps/admin), so the preview is the real thing: the shop tile,
 * the item photo, and the top of the item sheet. The styles are in `cards.css`, scoped to a
 * `.cg-cards` ancestor (Current puts it on <body>; the admin preview frame carries it too).
 *
 * No data fetching, routing or app state here: callers pass plain values.
 */

/** "Only 5 left" shows at this many or fewer; the admin's low-stock highlight uses the same number. */
export const LOW_STOCK_AT = 5;

/** An item photo on a flat tile: cut-outs sit inside (contain), framed photos fill (cover). */
export function ItemPhoto({
  photo,
  className,
  children,
  decorative = true,
}: {
  photo: CardPhoto;
  className: string;
  children?: ReactNode;
  decorative?: boolean;
}) {
  return (
    <span className={`${className}${photo.framed ? " fr" : ""}`}>
      {photo.src ? (
        <img
          className={itemPhotoClass(photo)}
          src={photo.src}
          alt={decorative ? "" : photo.alt}
          loading="lazy"
          decoding="async"
        />
      ) : (
        // No publishable photo: a quiet placeholder, never a request for the media directory.
        <span
          className="ph-empty"
          role={decorative ? undefined : "img"}
          aria-label={decorative ? undefined : photo.alt}
          data-testid="item-photo-placeholder"
        />
      )}
      {children}
    </span>
  );
}

/** Current supplies en-US grouped prices. The editor preview supplies raw numbers. */
export function RewardPrice({
  points,
  drawing,
  pointsPerPack,
}: {
  points: number | string;
  drawing?: boolean;
  pointsPerPack?: number | null;
}) {
  const packs = packsTo(
    typeof points === "string" ? Number(points.replaceAll(",", "")) : points,
    pointsPerPack,
  );
  return (
    <>
      <span className="price-points">
        <b className="num">{points}</b> pts
      </span>
      {drawing ? " an entry" : ""}
      {packs !== null ? (
        <>
          {" "}
          <span className="price-packs">
            <span className="price-separator">· </span>
            {packs.toLocaleString("en-US")} × {packs === 1 ? "12-pack" : "12-packs"}
          </span>
        </>
      ) : null}
    </>
  );
}

export interface ItemTileProps {
  name: string;
  points: number | string;
  pointsPerPack?: number | null;
  photo: CardPhoto;
  soldOut?: boolean;
  isNew?: boolean;
  /** A prize drawing: the price is per entry. */
  drawing?: boolean;
  /** Opens the item. Without it the tile is a plain block (the admin preview). */
  onClick?: () => void;
  testId?: string;
}

/** The shop tile: photo with its marker, name, and points. */
export function ItemTile({
  name,
  points,
  pointsPerPack,
  photo,
  soldOut = false,
  isNew = false,
  drawing = false,
  onClick,
  testId,
}: ItemTileProps) {
  const body = (
    <>
      <ItemPhoto photo={photo} className="tile-ph">
        {soldOut ? (
          <span className="mk mk-out">Out of stock</span>
        ) : isNew ? (
          <span className="mk mk-free">New</span>
        ) : null}
      </ItemPhoto>
      <span className="tile-n">{name}</span>
      <span className="tile-p">
        <RewardPrice pointsPerPack={pointsPerPack} points={points} drawing={drawing} />
      </span>
    </>
  );
  const className = `tile${soldOut ? " out" : ""}`;
  if (!onClick) {
    return (
      <div className={className} data-testid={testId}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      data-testid={testId}
      data-sold-out={soldOut ? "true" : undefined}
    >
      {body}
    </button>
  );
}

export interface ItemSheetTopProps {
  photo: CardPhoto;
  soldOut?: boolean;
  kicker: string;
  name: string;
  points: number | string;
  pointsPerPack?: number | null;
  drawing?: boolean;
  /** The rest of the sheet's text block, under the points (limits, notes, the description). */
  children?: ReactNode;
}

/** The top of the item sheet: the photo mat, then the kicker, name and points. */
export function ItemSheetTop({
  photo,
  soldOut = false,
  kicker,
  name,
  points,
  pointsPerPack,
  drawing = false,
  children,
}: ItemSheetTopProps) {
  return (
    <>
      <div className={`p-mat${photo.framed ? " fr" : ""}`}>
        {photo.src ? (
          <img className={itemPhotoClass(photo)} src={photo.src} alt={photo.alt} />
        ) : (
          <span
            className="ph-empty"
            role="img"
            aria-label={photo.alt}
            data-testid="item-photo-placeholder"
          />
        )}
        {soldOut ? <span className="mk mk-out">Out of stock</span> : null}
      </div>
      <div className="p-in">
        <p className="k">{kicker}</p>
        <h2 className="p-title">{name}</h2>
        <p className="p-pts">
          <RewardPrice pointsPerPack={pointsPerPack} points={points} drawing={drawing} />
        </p>
        {children}
      </div>
    </>
  );
}

/**
 * "Only 3 left" at 1 to LOW_STOCK_AT. Nothing for none left (the sold-out marker says that), a
 * number that isn't a whole one, or more. Callers show it for merch.
 */
export function LowStockLine({ left }: { left: number | null | undefined }) {
  if (typeof left !== "number" || !Number.isInteger(left) || left <= 0 || left > LOW_STOCK_AT)
    return null;
  return (
    <p className="p-limit" data-testid="item-low-stock">
      <span>Only {left} left</span>
    </p>
  );
}
