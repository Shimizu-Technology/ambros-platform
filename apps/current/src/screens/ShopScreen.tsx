import { Link, Navigate, useParams } from "react-router-dom";
import { ChipRow } from "../components/ChipRow";
import { IconBack } from "../components/Icons";
import { itemCardPhoto } from "../components/Media";
import { ItemTile } from "../components/RewardCards";
import { ScreenState } from "../components/ScreenState";
import { Footer } from "../components/Shell";
import { useSheet } from "../components/Sheet";
import type { CatalogCategory } from "../data/types";
import { ItemFlow } from "../flows/ItemFlow";
import { isRaffle } from "../lib/ladder";
import { formatPoints } from "../lib/points";
import { itemsInCategory, shopItems, shownCategories } from "../lib/shop";
import { useAppState } from "../state/AppState";

/** Shop all, one category at a time (never one long grid). */
export function ShopScreen() {
  const app = useAppState();
  const sheet = useSheet();
  const { category } = useParams<{ category?: string }>();
  if (app.data.status !== "ready")
    return <ScreenState status={app.data.status} onRetry={app.reload} />;

  const all = shopItems(app.data.catalog, app.data.promotions.pastDrops);
  const cats = shownCategories(app.data.catalog, all);
  const current = cats.find((c) => c.id === category);
  if (!cats[0])
    return (
      <div className="wrap shop">
        <Link className="back" to="/rewards">
          <IconBack />
          Rewards
        </Link>
        <h1 className="dh">Shop all</h1>
        <p className="line" data-testid="shop-empty">
          Nothing in the shop right now. Check back soon.
        </p>
        <Footer />
      </div>
    );
  if (!current) {
    // A row that isn't shown (empty, hidden by staff, or an old link) lands on All, where its
    // items are.
    const fallback = cats.some((c) => c.id === "all") ? "all" : cats[0].id;
    return <Navigate to={`/rewards/shop/${fallback}`} replace />;
  }
  const items = itemsInCategory(all, current.id as CatalogCategory["id"]);

  return (
    <div className="wrap shop">
      <Link className="back" to="/rewards">
        <IconBack />
        Rewards
      </Link>
      <h1 className="dh">{current.id === "all" ? "Shop all" : current.label}</h1>
      {current.id === "all" ? (
        <p className="line">Every item, by category.</p>
      ) : current.id === "new" ? (
        <p className="line">A few picks from the shop.</p>
      ) : null}
      <div className="shop-cols">
        <ChipRow label="Category" className="shop-cats" activeKey={current.id} testId="shop-chips">
          {cats.map((c) => (
            <Link
              key={c.id}
              className="chip"
              to={`/rewards/shop/${c.id}`}
              replace
              aria-current={c.id === current.id ? "page" : undefined}
            >
              {c.label} <span className="num">{itemsInCategory(all, c.id).length}</span>
            </Link>
          ))}
        </ChipRow>
        <div className="grid" data-testid="shop-grid">
          {items.map((i) => (
            <ItemTile
              key={i.id}
              name={i.name}
              points={formatPoints(i.points)}
              photo={itemCardPhoto(i)}
              soldOut={i.soldOut}
              isNew={i.isNew}
              drawing={isRaffle(i)}
              onClick={() => sheet.open(<ItemFlow itemId={i.id} />, i.name)}
              testId={`tile-${i.id}`}
            />
          ))}
        </div>
      </div>
      <Footer />
    </div>
  );
}
