import { Link, Navigate, useParams } from "react-router-dom";
import { ChipRow } from "../components/ChipRow";
import { IconBack } from "../components/Icons";
import { ItemPhoto } from "../components/Media";
import { ScreenState } from "../components/ScreenState";
import { Footer } from "../components/Shell";
import { useSheet } from "../components/Sheet";
import type { CatalogCategory } from "../data/types";
import { ItemFlow } from "../flows/ItemFlow";
import { isRaffle } from "../lib/ladder";
import { itemsInCategory, shopItems } from "../lib/shop";
import { useAppState } from "../state/AppState";

/** Shop all, one category at a time (never one long grid). */
export function ShopScreen() {
  const app = useAppState();
  const sheet = useSheet();
  const { category } = useParams<{ category?: string }>();
  if (app.data.status !== "ready")
    return <ScreenState status={app.data.status} onRetry={app.reload} />;

  const cats = app.data.catalog.categories;
  const current = cats.find((c) => c.id === category);
  if (!current) return <Navigate to={`/rewards/shop/${cats[0]?.id ?? "new"}`} replace />;
  const all = shopItems(app.data.catalog, app.data.promotions.pastDrops);
  const items = itemsInCategory(all, current.id as CatalogCategory["id"]);

  return (
    <div className="wrap shop">
      <Link className="back" to="/rewards">
        <IconBack />
        Rewards
      </Link>
      <h1 className="dh">Shop all</h1>
      <p className="line">Every item, by category.</p>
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
              {c.label.replace(" this week", "")}{" "}
              <span className="num">{itemsInCategory(all, c.id).length}</span>
            </Link>
          ))}
        </ChipRow>
        <div className="grid" data-testid="shop-grid">
          {items.map((i) => (
            <button
              key={i.id}
              type="button"
              className={`tile${i.soldOut ? " out" : ""}`}
              onClick={() => sheet.open(<ItemFlow itemId={i.id} />, i.name)}
              data-testid={`tile-${i.id}`}
              data-sold-out={i.soldOut ? "true" : undefined}
            >
              <ItemPhoto item={i} className="tile-ph">
                {i.soldOut ? (
                  <span className="mk mk-out">Out of stock</span>
                ) : i.isNew ? (
                  <span className="mk mk-free">New</span>
                ) : null}
              </ItemPhoto>
              <span className="tile-n">{i.name}</span>
              <span className="tile-p">
                <b className="num">{i.points}</b> pts{isRaffle(i) ? " an entry" : ""}
              </span>
            </button>
          ))}
        </div>
      </div>
      <Footer />
    </div>
  );
}
