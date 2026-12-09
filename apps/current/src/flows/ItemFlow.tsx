import { useState } from "react";
import { Link } from "react-router-dom";
import { ChipRow } from "../components/ChipRow";
import { IconBack, IconBell, IconCheck } from "../components/Icons";
import { ItemPhoto } from "../components/Media";
import { useSheet } from "../components/Sheet";
import { DEMO_RULES_LABEL } from "../data/fixtures";
import type { RewardItem } from "../data/types";
import { mediaUrl } from "../lib/config";
import { isRaffle } from "../lib/ladder";
import { pickupDays, storeDaysLabel } from "../lib/pickup";
import { dropWhenLong, dropWhenShort, weekdayMonthDay } from "../lib/time";
import { useAppState } from "../state/AppState";
import { useDrop } from "../state/useDrop";
import { JoinFlow } from "./JoinFlow";

type Step = "detail" | "store" | "time" | "review" | "done" | "raffle-done";
const SIZES = ["S", "M", "L", "XL", "2XL"];
/** Spec §3: a pickup is held 7 days past its window; expiry or cancel refunds the points. */
const PICKUP_HOLD =
  "We hold it for 7 days after your pickup window. If it expires or you cancel, your points come back.";

function Steps({ n }: { n: number }) {
  return (
    <div className="steps">
      <span className="k">Step {n} of 3</span>
      <i>
        <b style={{ transform: `scaleX(${n / 3})` }} />
      </i>
    </div>
  );
}

function Mini({ item, size }: { item: RewardItem; size: string | null }) {
  return (
    <div className="mini">
      <ItemPhoto item={item} className="mini-ph" />
      <div>
        <b>{item.name}</b>
        <span>
          {item.points} pts{size ? ` · Size ${size}` : ""}
        </span>
      </div>
    </div>
  );
}

/** Item detail and the redeem flows: pickup (store → day → time → review → code) or a raffle entry. */
export function ItemFlow({ itemId }: { itemId: string }) {
  const app = useAppState();
  const { hero, now } = useDrop();
  const sheet = useSheet();
  const item = app.itemById(itemId);
  const [step, setStep] = useState<Step>("detail");
  const [qty, setQty] = useState(1);
  const [size, setSize] = useState<string | null>(null);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [windowId, setWindowId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!item) {
    return (
      <div className="p-in">
        <h2 className="p-title">Not available</h2>
        <p className="p-text">This item isn’t in the shop any more.</p>
      </div>
    );
  }

  const raffle = isRaffle(item);
  const drop = hero.kind === "drop" ? hero.drop : null;
  const isLead = Boolean(drop && drop.leadItemId === item.id);
  const isDraw = item.category === "drop";
  const live = hero.kind === "drop" && hero.phase === "live";
  const cost = item.points * (raffle ? qty : 1);
  const shortBy = cost - app.points;
  const owned = app.orders.some((o) => o.item.id === item.id);
  const store = app.data.stores.find((s) => s.id === storeId) ?? null;
  const windows = app.clients.pickup.windows();
  const openJoin = () =>
    sheet.replace(<JoinFlow pending={{ type: "item", itemId: item.id }} />, "Join Rewards");

  async function redeem() {
    if (!app.isMember) return openJoin();
    if (app.points < cost || busy) return;
    if (!raffle) {
      setStep("store");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const res = await app.clients.pickup.enterRaffle(item!.id, qty);
      app.addEntries(item!.id, qty);
      app.addPoints(-cost);
      setCode(res.confirmationCode);
      setStep("raffle-done");
    } catch {
      setError("We couldn’t enter you in the draw. Your points weren’t used. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!store || !day || !windowId || busy) return;
    setError("");
    setBusy(true);
    try {
      const res = await app.clients.pickup.bookPickup({
        itemId: item!.id,
        storeId: store.id,
        day,
        windowId,
        size,
      });
      const d = pickupDays(store, now).find((x) => x.iso === day);
      app.addOrder({
        code: res.confirmationCode,
        item: item!,
        size,
        storeName: store.name,
        dayLabel: d ? `${d.dow} ${d.label}` : day,
        windowLabel: windows.find((w) => w.id === windowId)?.label ?? "",
      });
      app.addPoints(-item!.points);
      setCode(res.confirmationCode);
      setStep("done");
    } catch {
      setError("We couldn’t book that pickup. Your points weren’t used. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const toggleNotify = () => {
    if (!drop) return;
    if (!app.isMember) {
      sheet.replace(
        <JoinFlow
          pending={{
            type: "notify",
            dropId: drop.id,
            whenLong: dropWhenLong(Date.parse(drop.startsAt)),
          }}
        />,
        "Join Rewards",
      );
      return;
    }
    const on = !app.notified.has(drop.id);
    const dropId = drop.id;
    app.setNotified(dropId, on);
    app.clients.promotions.requestDropNotify(dropId, on).catch(() => {
      app.setNotified(dropId, !on);
      setError("We couldn’t save that. Try again.");
    });
  };

  if (step === "detail") {
    let footer;
    if (isLead && drop && !live) {
      const on = app.notified.has(drop.id);
      footer = (
        <>
          <button type="button" className="btn btn-primary btn-block" disabled>
            Drops {dropWhenShort(Date.parse(drop.startsAt))}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={toggleNotify}
            aria-pressed={on}
          >
            {on ? <IconCheck /> : <IconBell />} {on ? "Interest saved" : "Notify me"}
          </button>
        </>
      );
    } else if (isLead && owned) {
      footer = (
        <button type="button" className="btn btn-primary btn-block" disabled>
          You’ve got yours · 1 per member
        </button>
      );
    } else if (!app.isMember) {
      footer = (
        <>
          <button type="button" className="btn btn-primary btn-block" onClick={openJoin}>
            Join Rewards to {raffle ? "enter" : "redeem"}
          </button>
          <p className="hint">
            Browsing is open to everyone. {raffle ? "Entering" : "Redeeming"} needs an account.
          </p>
        </>
      );
    } else if (shortBy > 0) {
      footer = (
        <>
          <button type="button" className="btn btn-primary btn-block" disabled>
            {raffle ? "Enter" : "Redeem"} · {cost} pts
          </button>
          <p className="hint">
            You need {shortBy} more points.{" "}
            <Link className="linkbtn" to="/scan" onClick={sheet.close}>
              Scan a code
            </Link>
          </p>
        </>
      );
    } else if (item.hasSizes && !size) {
      footer = (
        <button type="button" className="btn btn-primary btn-block" disabled>
          Pick a size
        </button>
      );
    } else {
      footer = (
        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={() => void redeem()}
          disabled={busy}
        >
          {raffle ? `Enter${qty > 1 ? ` ${qty} times` : ""} · ${cost} pts` : `Redeem · ${cost} pts`}
        </button>
      );
    }
    const drawWhen = item.drawAt ? weekdayMonthDay(Date.parse(item.drawAt)) : "";
    const kicker =
      isLead && drop
        ? `Drop ${drop.number} · ${drop.collab}`
        : isDraw
          ? "Drop · Draw"
          : raffle
            ? `Raffle · drawn ${drawWhen}`
            : item.isNew
              ? "New this week"
              : "Rewards";
    const text = isDraw
      ? `Only ${item.made ?? 12} were made, so it’s a draw, not a race. Each entry is ${item.points} points. Winners are drawn ${drawWhen} (demo date), announced on @currentguam, and pick up at a store with ID.`
      : raffle
        ? `One raffle entry. You’re not buying the item. Enter as many times as you like; winners are drawn ${drawWhen} (demo date) and announced on @currentguam.`
        : isLead && drop
          ? `Red camo, double canopy, made for Guam beaches. ${live ? `${drop.stockLeft} of ${drop.stockTotal} left.` : `Goes live ${dropWhenLong(Date.parse(drop.startsAt))}.`} Pick it up at one of 7 stores with a photo ID that matches your account.`
          : `Pick it up at one of 7 stores with a photo ID that matches your account. ${PICKUP_HOLD}`;
    return (
      <div data-testid="item-detail">
        <div className={`p-mat${item.image.framed ? " fr" : ""}`}>
          <img src={mediaUrl(item.image.path)} alt={item.image.alt} />
        </div>
        <div className="p-in">
          <p className="k">{kicker}</p>
          <h2 className="p-title">{item.name}</h2>
          <p className="p-pts">
            <b className="num">{item.points}</b> pts{raffle ? " an entry" : ""}
          </p>
          {isLead && drop ? (
            <p className="p-limit">
              <span>{drop.perMemberLimit} per member</span>
              <span>{drop.stockTotal} on island</span>
              <span>
                {live ? `${drop.stockLeft} left` : dropWhenShort(Date.parse(drop.startsAt))}
              </span>
            </p>
          ) : null}
          {raffle ? <p className="demo-note">{DEMO_RULES_LABEL}</p> : null}
          <p className="p-text">{text}</p>
        </div>
        {item.hasSizes ? (
          <>
            <p className="lbl">Size</p>
            <ChipRow label="Size" className="sizes" activeKey={size}>
              {SIZES.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="size"
                  aria-pressed={size === s}
                  onClick={() => setSize(s)}
                >
                  {s}
                </button>
              ))}
            </ChipRow>
          </>
        ) : null}
        {raffle && app.isMember ? (
          <>
            <p className="lbl">Entries</p>
            <div className="qty">
              <button
                type="button"
                aria-label="One fewer entry"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
              >
                −
              </button>
              <output className="num" aria-live="polite">
                {qty}
              </output>
              <button
                type="button"
                aria-label="One more entry"
                onClick={() => setQty((q) => Math.min(10, q + 1))}
              >
                +
              </button>
            </div>
          </>
        ) : null}
        <div className="spacer" />
        <p className="msg pad" role="alert">
          {error}
        </p>
        <div className="pfoot">{footer}</div>
      </div>
    );
  }

  const back = (to: Step) => (
    <button type="button" className="btn btn-ghost" aria-label="Back" onClick={() => setStep(to)}>
      <IconBack />
    </button>
  );

  if (step === "store") {
    return (
      <div data-testid="pickup-store">
        <Steps n={1} />
        <Mini item={item} size={size} />
        <p className="lbl">Where do you want to pick it up?</p>
        <div className="opts" role="group" aria-label="Pickup store">
          {app.data.stores.map((s) => (
            <button
              key={s.id}
              type="button"
              className="opt"
              aria-pressed={storeId === s.id}
              onClick={() => {
                setStoreId(s.id);
                setDay(null);
                setWindowId(null);
              }}
            >
              <span>
                <b>{s.name}</b>
                <span>
                  {s.area ? `${s.area} · ` : ""}Pickup {storeDaysLabel(s)}
                </span>
              </span>
              <i className="rad" />
            </button>
          ))}
        </div>
        <div className="pfoot two">
          {back("detail")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!store}
            onClick={() => setStep("time")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "time" && store) {
    const days = pickupDays(store, now);
    return (
      <div data-testid="pickup-time">
        <Steps n={2} />
        <Mini item={item} size={size} />
        <p className="lbl">Pick a day at {store.name}</p>
        <ChipRow label="Pickup day" activeKey={day}>
          {days.map((d) => (
            <button
              key={d.iso}
              type="button"
              className="chip"
              aria-pressed={day === d.iso}
              onClick={() => setDay(d.iso)}
            >
              {d.dow} <span className="num">{d.label}</span>
            </button>
          ))}
        </ChipRow>
        <p className="lbl">Pick a time</p>
        <div className="opts" role="group" aria-label="Pickup time">
          {windows.map((w) => (
            <button
              key={w.id}
              type="button"
              className="opt"
              aria-pressed={windowId === w.id}
              disabled={!day}
              onClick={() => setWindowId(w.id)}
            >
              <span>
                <b>{w.label}</b>
                <span>The redemption team meets you at the store</span>
              </span>
              <i className="rad" />
            </button>
          ))}
        </div>
        <div className="pfoot two">
          {back("store")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!day || !windowId}
            onClick={() => setStep("review")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "review" && store) {
    const d = pickupDays(store, now).find((x) => x.iso === day);
    return (
      <div data-testid="pickup-review">
        <Steps n={3} />
        <Mini item={item} size={size} />
        <p className="lbl">Check your pickup</p>
        <dl className="summary">
          <div>
            <dt>Store</dt>
            <dd>{store.name}</dd>
          </div>
          <div>
            <dt>Day</dt>
            <dd>{d?.long}</dd>
          </div>
          <div>
            <dt>Time</dt>
            <dd>{windows.find((w) => w.id === windowId)?.label}</dd>
          </div>
          <div>
            <dt>Points</dt>
            <dd>
              {item.points} of {app.points}
            </dd>
          </div>
          <div>
            <dt>Left after</dt>
            <dd>{app.points - item.points} pts</dd>
          </div>
        </dl>
        <p className="fine pad">Bring a photo ID that matches your account. {PICKUP_HOLD}</p>
        <p className="msg pad" role="alert">
          {error}
        </p>
        <div className="pfoot two">
          {back("time")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void confirm()}
          >
            Confirm pickup
          </button>
        </div>
      </div>
    );
  }

  if (step === "done" && store) {
    const d = pickupDays(store, now).find((x) => x.iso === day);
    return (
      <div data-testid="pickup-done">
        <div className="done">
          <div className="ok">
            <IconCheck />
          </div>
          <h2>Pickup booked</h2>
          <p>Show this code and your ID at {store.name}.</p>
          <div className="code num" aria-label={`Confirmation code ${code}`}>
            {code}
          </div>
        </div>
        <dl className="summary">
          <div>
            <dt>Item</dt>
            <dd>
              {item.name}
              {size ? ` · ${size}` : ""}
            </dd>
          </div>
          <div>
            <dt>When</dt>
            <dd>
              {d?.long}
              <br />
              {windows.find((w) => w.id === windowId)?.label}
            </dd>
          </div>
          <div>
            <dt>Balance</dt>
            <dd>{app.points} pts</dd>
          </div>
        </dl>
        <p className="fine pad">Demo booking: no text or email is sent from this preview.</p>
        <div className="pfoot">
          <button type="button" className="btn btn-primary btn-block" onClick={sheet.close}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="raffle-done">
      <div className="done">
        <div className="ok">
          <IconCheck />
        </div>
        <h2>You’re in the draw</h2>
        <p>
          {qty} {qty > 1 ? "entries" : "entry"} for the {item.name}
          {item.drawAt ? `, drawn ${weekdayMonthDay(Date.parse(item.drawAt))}` : ""}. Winners are
          announced on @currentguam and contacted directly.
        </p>
        <div className="code num">{code}</div>
      </div>
      <p className="demo-note pad">{DEMO_RULES_LABEL}</p>
      <div className="pfoot">
        <button type="button" className="btn btn-primary btn-block" onClick={sheet.close}>
          Done
        </button>
      </div>
    </div>
  );
}
