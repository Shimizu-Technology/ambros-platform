import { useState } from "react";
import type { AdminApiClient } from "../lib/api";
import { ScreenHeader } from "./ScreenHeader";
import { RewardItemsPanel } from "./RewardItemsPanel";
import { PickupStoresPanel } from "./PickupStoresPanel";
import { RewardCategoriesPanel } from "./RewardCategoriesPanel";
import { RewardPickupsPanel, type PickupFilters } from "./RewardPickupsPanel";
import { RewardPickListPanel } from "./RewardPickListPanel";
import { RewardDrawingsPanel } from "./RewardDrawingsPanel";
import { RewardRulesPanel } from "./RewardRulesPanel";
import { ConfirmDialog } from "../ui";

/**
 * Current Guam Rewards shop (p2.06). Items and pickup stores need `current.rewards_catalog`;
 * the pickups list needs `current.redemptions`. View-only staff see the lists with no write
 * controls; the API checks every request either way. Slice R5 adds "To send to stores", the
 * warehouse pick list, for the Rewards team (manage on either key). Slice D1 adds Drawings: each
 * prize drawing's entries, the draw, the winners and "Call off and refund" (current.redemptions).
 * Slice TB-dash adds Daily limit: the most points a member can use in one day (catalog view/manage).
 * Slice R4 renames the tab Rules: it also holds the store visit rules.
 */
interface RewardsShopViewProps {
  api: AdminApiClient;
  canViewCatalog: boolean;
  canManageCatalog: boolean;
  canViewRedemptions: boolean;
  canManageRedemptions: boolean;
  /** Opened from a member's page (slice M1): start on Pickups, showing this one pickup. */
  openPickupCode?: string | null;
}

type Tab = "items" | "categories" | "stores" | "pickups" | "drawings" | "pick_list" | "daily_limit";

const UNSAVED_THING: Partial<Record<Tab, string>> = {
  items: "item",
  categories: "category",
  stores: "store",
  daily_limit: "rule",
};

export function RewardsShopView({
  api,
  canViewCatalog,
  canManageCatalog,
  canViewRedemptions,
  canManageRedemptions,
  openPickupCode,
}: RewardsShopViewProps) {
  const openOnPickup = Boolean(openPickupCode) && canViewRedemptions;
  const canPickList = canManageCatalog || canManageRedemptions;
  const tabs: { id: Tab; label: string }[] = [
    ...(canViewCatalog
      ? [
          { id: "items" as const, label: "Items" },
          { id: "categories" as const, label: "Categories" },
          { id: "stores" as const, label: "Pickup stores" },
        ]
      : []),
    ...(canViewRedemptions
      ? [
          { id: "pickups" as const, label: "Pickups" },
          { id: "drawings" as const, label: "Drawings" },
        ]
      : []),
    ...(canPickList ? [{ id: "pick_list" as const, label: "To send to stores" }] : []),
    ...(canViewCatalog ? [{ id: "daily_limit" as const, label: "Rules" }] : []),
  ];
  const [tab, setTab] = useState<Tab>(openOnPickup ? "pickups" : (tabs[0]?.id ?? "items"));
  // The item or store editor's unsaved changes: switching away asks first.
  const [itemsDirty, setItemsDirty] = useState(false);
  const [storesDirty, setStoresDirty] = useState(false);
  const [categoriesDirty, setCategoriesDirty] = useState(false);
  const [limitDirty, setLimitDirty] = useState(false);
  const [pending, setPending] = useState<{
    tab: Tab;
    filters?: Partial<PickupFilters>;
  } | null>(null);
  // Opening Pickups from an item's counts starts it filtered to that item (a fresh panel each time).
  // From a member's page: every status, so a collected or cancelled pickup shows too.
  const [pickupFilters, setPickupFilters] = useState<Partial<PickupFilters> | undefined>(() =>
    openOnPickup ? { status: "", code: openPickupCode ?? "" } : undefined,
  );
  const [pickupsKey, setPickupsKey] = useState(0);
  const dirty =
    (tab === "items" && itemsDirty) ||
    (tab === "categories" && categoriesDirty) ||
    (tab === "stores" && storesDirty) ||
    (tab === "daily_limit" && limitDirty);

  function go(next: Tab, filters?: Partial<PickupFilters>) {
    if (next === "pickups") {
      setPickupFilters(filters);
      setPickupsKey((k) => k + 1);
    }
    setTab(next);
  }

  function chooseTab(next: Tab, filters?: Partial<PickupFilters>) {
    if (next === tab && !filters) return;
    if (dirty) setPending({ tab: next, filters });
    else go(next, filters);
  }

  return (
    <section className="space-y-6" data-testid="rewards-shop-view">
      <ScreenHeader section="rewards_shop" />
      {/* Plain buttons (normal Tab and Enter), not an ARIA tablist that would promise arrow keys. */}
      <div
        role="group"
        aria-label="Rewards shop sections"
        data-scroll-row="true"
        className="-mx-1 flex snap-x flex-nowrap gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] print:hidden [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            data-section-button
            aria-pressed={tab === t.id}
            onClick={() => chooseTab(t.id)}
            className={`min-h-11 shrink-0 snap-start whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${
              tab === t.id
                ? "bg-neutral-900 text-white"
                : "border border-neutral-300 text-neutral-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "items" && canViewCatalog ? (
        <RewardItemsPanel
          api={api}
          canManage={canManageCatalog}
          onDirtyChange={setItemsDirty}
          onShowPickups={
            canViewRedemptions
              ? (itemId, status) => chooseTab("pickups", { itemId, status })
              : undefined
          }
        />
      ) : tab === "categories" && canViewCatalog ? (
        <RewardCategoriesPanel
          api={api}
          canManage={canManageCatalog}
          onDirtyChange={setCategoriesDirty}
        />
      ) : tab === "stores" && canViewCatalog ? (
        <PickupStoresPanel api={api} canManage={canManageCatalog} onDirtyChange={setStoresDirty} />
      ) : tab === "pickups" && canViewRedemptions ? (
        <RewardPickupsPanel
          key={pickupsKey}
          api={api}
          canManage={canManageRedemptions}
          initialFilters={pickupFilters}
        />
      ) : tab === "drawings" && canViewRedemptions ? (
        <RewardDrawingsPanel api={api} />
      ) : tab === "pick_list" && canPickList ? (
        <RewardPickListPanel api={api} />
      ) : tab === "daily_limit" && canViewCatalog ? (
        <RewardRulesPanel api={api} canManage={canManageCatalog} onDirtyChange={setLimitDirty} />
      ) : null}
      <ConfirmDialog
        open={pending !== null}
        title="Leave without saving?"
        message={`Your changes to this ${UNSAVED_THING[tab] ?? "item"} haven't been saved. If you leave now, they're lost.`}
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending) go(pending.tab, pending.filters);
          setPending(null);
          setItemsDirty(false);
          setStoresDirty(false);
          setCategoriesDirty(false);
          setLimitDirty(false);
        }}
      />
    </section>
  );
}
