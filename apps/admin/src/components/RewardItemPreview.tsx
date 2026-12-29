import {
  type CardPhoto,
  drawDateLabel,
  ItemSheetTop,
  ItemTile,
  LowStockLine,
  shopItemKicker,
  shopItemText,
} from "@ambros/current-cards";
import "@ambros/current-cards/fonts.css";
import { Button } from "../ui";
import "@ambros/current-cards/cards.css";

/** What the editor has typed so far (unsaved), in the shapes the member app shows. */
export interface RewardItemPreviewValues {
  name: string;
  points: number | null;
  pointsPerPack?: number | null;
  description: string;
  /** A prize drawing (kind "raffle" in the API): points are per entry. */
  drawing: boolean;
  /** The draw instant, ISO 8601, or null. */
  drawAt: string | null;
  isNew: boolean;
  /** Stock left (merch). */
  stock: number | null;
  perMemberLimit: number | null;
  photo: CardPhoto;
  /** The demo notice a drawing carries until its rules and free entry are published, or null. */
  demoNotice: string | null;
  /** Stores members can book now ("one of 7 stores"); null when the list couldn't be loaded. */
  storeCount: number | null;
}

/**
 * "How members will see it": the Current Guam shop tile and the top of the item sheet, drawn with
 * the member app's own components (@ambros/current-cards) from the form's unsaved values, at
 * phone width. Nothing here is saved or sent anywhere.
 */
export function RewardItemPreview({
  values,
  onRetryStores,
}: {
  values: RewardItemPreviewValues;
  /** Shown with a note when the store count isn't known: asks again. */
  onRetryStores?: () => void;
}) {
  const name = values.name.trim() || "Item name";
  const points = values.points !== null && values.points > 0 ? values.points : 0;
  // A half-typed or fractional number ("", "-", "1e", "2.5") is no number at all, never "NaN left"
  // or "2.5 left": the same rule as the member app's LowStockLine.
  const whole = (n: number | null) => (n !== null && Number.isInteger(n) ? n : null);
  const stock = whole(values.stock);
  const limit = whole(values.perMemberLimit);
  const soldOut = !values.drawing && stock !== null && stock <= 0;
  const drawWhen = values.drawing ? drawDateLabel(values.drawAt) : "";
  const demo = values.drawing && values.demoNotice !== null;
  const photo = { ...values.photo, alt: values.photo.alt.trim() || name };
  return (
    <section
      aria-labelledby="reward-preview-heading"
      className="space-y-3"
      data-testid="reward-item-preview"
    >
      <div className="space-y-1">
        <h2 id="reward-preview-heading" className="text-base font-bold text-neutral-950">
          How members will see it
        </h2>
        <p className="text-sm text-neutral-600">
          It changes as you type. Nothing is saved until you press Save item.
        </p>
        {values.storeCount === null && !values.drawing ? (
          <div className="space-y-2 pt-1" data-testid="reward-item-preview-stores-unknown">
            <p className="text-sm text-neutral-700">
              We couldn’t check which stores take pickups, so the number of stores is left out.
            </p>
            {onRetryStores ? <Button onClick={onRetryStores}>Check again</Button> : null}
          </div>
        ) : null}
      </div>
      <div
        className="cg-cards cg-cards-frame mx-auto w-full max-w-[360px] overflow-hidden rounded-xl border border-hairline"
        // Read out once as a picture of the screen, not as a second copy of the form.
        aria-hidden="true"
        data-testid="reward-item-preview-frame"
      >
        <p className="px-4 pt-4 text-xs font-semibold tracking-wide text-neutral-600 uppercase">
          In the shop
        </p>
        <div className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 pt-2 pb-4">
          <ItemTile
            name={name}
            points={points}
            pointsPerPack={values.pointsPerPack}
            photo={photo}
            soldOut={soldOut}
            isNew={values.isNew}
            drawing={values.drawing}
            testId="reward-item-preview-tile"
          />
        </div>
        <p className="border-t border-hairline px-4 pt-4 text-xs font-semibold tracking-wide text-neutral-600 uppercase">
          When they tap it
        </p>
        <div data-testid="reward-item-preview-sheet">
          <ItemSheetTop
            photo={photo}
            soldOut={soldOut}
            kicker={shopItemKicker({ drawing: values.drawing, drawWhen, isNew: values.isNew })}
            name={name}
            points={points}
            pointsPerPack={values.pointsPerPack}
            drawing={values.drawing}
          >
            {!values.drawing && !soldOut ? <LowStockLine left={stock} /> : null}
            {demo ? <p className="demo-note">{values.demoNotice}</p> : null}
            <p className="p-text">
              {shopItemText({
                drawing: values.drawing,
                description: values.description,
                drawWhen,
                demo,
                storeCount: values.storeCount,
                perMemberLimit: limit,
              })}
            </p>
          </ItemSheetTop>
        </div>
      </div>
    </section>
  );
}
