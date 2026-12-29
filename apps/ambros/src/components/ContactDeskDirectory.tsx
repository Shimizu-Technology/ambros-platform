import { useState } from "react";
import { ChevronDown, Mail, MessageCircle, Phone, PhoneCall, type LucideIcon } from "lucide-react";
import {
  deskChannels,
  desksForCategory,
  telHref,
  type ContactDesksState,
  type DeskChannelKind,
  type PublicContactDesk,
} from "../lib/contactDesks";

const CHANNEL_ICONS: Record<DeskChannelKind, LucideIcon> = {
  phone: Phone,
  whatsapp: MessageCircle,
  email: Mail,
  main_line: PhoneCall,
};

/** Channel links for one desk: only the channels that are set, each a real tel/wa.me/mailto link. */
export function DeskChannelLinks({
  desk,
  compact = false,
}: {
  desk: PublicContactDesk;
  compact?: boolean;
}) {
  const channels = deskChannels(desk);
  if (channels.length === 0) return null;
  return (
    <ul
      className={`desk-ch${compact ? " desk-ch--compact" : ""}`}
      aria-label={`Ways to reach ${desk.name}`}
    >
      {channels.map((channel) => {
        const Icon = CHANNEL_ICONS[channel.kind];
        const external = channel.kind === "whatsapp";
        return (
          <li key={channel.kind}>
            <a
              className="desk-link"
              href={channel.href}
              aria-label={channel.ariaLabel}
              data-channel={channel.kind}
              {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            >
              <Icon className="desk-ic" aria-hidden="true" />
              <span className="desk-link-label">{channel.label}</span>{" "}
              <span className="desk-link-value">{channel.value}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function DemoNumberLabel({ desk }: { desk: PublicContactDesk }) {
  if (!desk.is_demo_placeholder) return null;
  return (
    <span className="desk-demo" data-testid={`desk-demo-${desk.slug}`}>
      Demo number · not a real line yet
    </span>
  );
}

/** One desk, as a ruled row: name, what it handles, hours, then its channels. */
export function DeskEntry({
  desk,
  headingLevel = "h3",
  sharedLine = false,
  compact = false,
}: {
  desk: PublicContactDesk;
  headingLevel?: "h2" | "h3" | "h4";
  sharedLine?: boolean;
  compact?: boolean;
}) {
  const Heading = headingLevel;
  const askFor = /\bdesk$/i.test(desk.name) ? desk.name : `${desk.name} desk`;
  const meta = [
    telHref(desk.main_line_phone) ? `Ask for the ${askFor}.` : null,
    desk.hours_text,
    desk.display_contact_name ? `Ask for ${desk.display_contact_name}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className={`desk${compact ? " desk--compact" : ""}`} data-testid={`desk-${desk.slug}`}>
      <div className="desk-head">
        <Heading className="desk-name">{desk.name}</Heading>
        <DemoNumberLabel desk={desk} />
      </div>
      {desk.description ? <p className="desk-desc">{desk.description}</p> : null}
      {meta ? <p className="desk-meta">{meta}</p> : null}
      <DeskChannelLinks
        desk={sharedLine ? { ...desk, main_line_phone: null } : desk}
        compact={compact}
      />
    </div>
  );
}

/**
 * The desk(s) for one or more brand divisions, shown under a `/brands` division and on brand
 * detail pages. Text only (no logos or product imagery).
 */
export function DivisionDesks({
  desks,
  categorySlugs,
  testId,
  headingLevel = "h3",
}: {
  desks: PublicContactDesk[];
  categorySlugs: string[];
  testId?: string;
  headingLevel?: "h2" | "h3" | "h4";
}) {
  const matched: PublicContactDesk[] = [];
  for (const slug of categorySlugs) {
    for (const desk of desksForCategory(desks, slug)) {
      if (!matched.some((m) => m.slug === desk.slug)) matched.push(desk);
    }
  }
  if (matched.length === 0) return null;
  return (
    <aside className="desk-inline" aria-label="Who to contact" data-testid={testId}>
      <p className="label desk-inline-kicker">Who to contact</p>
      {matched.map((desk) => (
        <DeskEntry key={desk.slug} desk={desk} headingLevel={headingLevel} compact />
      ))}
    </aside>
  );
}

/**
 * Compact notice for pages that show division desks (`/brands`, brand detail): when the desk
 * request is loading, say so; when it fails, offer a retry instead of silently showing no desk.
 * Hidden once loaded, including when the directory simply has no matching desk.
 */
export function DeskDirectoryNotice({
  state,
  onRetry,
}: {
  state: ContactDesksState;
  onRetry: () => void;
}) {
  if (state.status === "loading") {
    return (
      <p className="desk-notice" role="status" data-testid="desk-directory-loading">
        Loading who to contact…
      </p>
    );
  }
  if (state.status !== "error") return null;
  return (
    <p className="desk-notice" role="alert" data-testid="desk-directory-error">
      <span>
        Who to contact: the desk directory did not load. Call the main line at{" "}
        <a href="tel:+16714771826">(671) 477-1826</a>, or
      </span>
      <button type="button" className="btn btn-secondary" onClick={onRetry}>
        Retry
      </button>
    </p>
  );
}

interface DeskGroup {
  key: string;
  name: string;
  desks: PublicContactDesk[];
}

function groupByBranch(desks: PublicContactDesk[]): DeskGroup[] {
  const groups: DeskGroup[] = [];
  for (const desk of desks) {
    const key = desk.branch?.slug ?? "other";
    let group = groups.find((g) => g.key === key);
    if (!group) {
      group = { key, name: desk.branch?.name ?? "Other desks", desks: [] };
      groups.push(group);
    }
    group.desks.push(desk);
  }
  return groups;
}

/** The island whose desks start open: Guam HQ, or the first island when Guam has none. */
const DEFAULT_OPEN_GROUP = "guam-hq";

/**
 * Public "Who to contact for what" directory on `/contact`. Built to be scanned on a phone and
 * to stay short: desks grouped by island (Guam first, as the API orders them), Guam open and
 * the other islands behind a 44px disclosure each, one ruled row per desk, and every channel a
 * large tap target. A disclosure opens below its own header, so the header never moves
 * (UI-07). Plain text only.
 */
export function ContactDeskDirectory({
  state,
  onRetry,
}: {
  state: ContactDesksState;
  onRetry?: () => void;
}) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  if (state.status === "ok" && state.desks.length === 0) return null;
  const groups = groupByBranch(state.desks);
  const defaultOpen = groups.some((g) => g.key === DEFAULT_OPEN_GROUP)
    ? DEFAULT_OPEN_GROUP
    : groups[0]?.key;
  const openIn = (state: Record<string, boolean>, key: string) => state[key] ?? key === defaultOpen;
  const isOpen = (key: string) => openIn(toggled, key);

  return (
    <section
      className="desks-sec"
      id="who-to-contact"
      aria-labelledby="desks-title"
      data-testid="contact-desk-directory"
    >
      <div className="ambros-wrap">
        <div className="sec-head">
          <p className="kicker">Who to contact for what</p>
          <h2 className="h2" id="desks-title">
            Reach the right desk first.
          </h2>
          <p className="lede">
            Call your island’s main line and ask for the desk that handles your order. For infant
            formula, jerky or tobacco inquiries, ask the operator to connect you.
          </p>
        </div>

        {state.status === "loading" ? (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            className="desk-list"
            data-testid="desks-loading"
          >
            {[0, 1, 2].map((i) => (
              <div key={i} className="desk">
                <span className="block h-5 w-1/3 animate-pulse rounded bg-paper-2" />
                <span className="mt-3 block h-11 w-2/3 animate-pulse rounded bg-paper-2" />
              </div>
            ))}
            <span className="sr-only">Loading the desk directory…</span>
          </div>
        ) : state.status === "error" ? (
          <div role="alert" className="desk-error" data-testid="desks-error">
            <p className="m-0">{state.message}</p>
            {onRetry ? (
              <button type="button" className="btn btn-secondary" onClick={onRetry}>
                Retry
              </button>
            ) : null}
          </div>
        ) : (
          groups.map((group) => {
            const open = isOpen(group.key);
            const lines = group.desks.filter((desk) => telHref(desk.main_line_phone));
            const main = lines[0]?.main_line_phone;
            const href = telHref(main);
            const shared =
              href &&
              lines.length > 1 &&
              lines.every((desk) => telHref(desk.main_line_phone) === href);
            const panelId = `desk-panel-${group.key}`;
            return (
              <div key={group.key} className="desk-group" data-testid={`desk-group-${group.key}`}>
                <h3 className="desk-group-name">
                  <button
                    type="button"
                    className="desk-group-toggle"
                    aria-expanded={open}
                    aria-controls={panelId}
                    data-testid={`desk-group-toggle-${group.key}`}
                    onClick={() =>
                      // From the latest state, so two quick taps always toggle twice.
                      setToggled((prev) => ({ ...prev, [group.key]: !openIn(prev, group.key) }))
                    }
                  >
                    <span className="label">{group.name}</span>{" "}
                    <span className="desk-group-count">
                      {group.desks.length} {group.desks.length === 1 ? "desk" : "desks"}
                    </span>
                    <ChevronDown className="desk-group-chev" aria-hidden="true" />
                  </button>
                </h3>
                <ul className="desk-list" role="list" id={panelId} hidden={!open}>
                  {shared && (
                    <li className="col-span-full pt-4">
                      <a className="desk-link" data-channel="main_line" href={href}>
                        <PhoneCall className="desk-ic" aria-hidden="true" />
                        <span className="desk-link-label">Main line</span>{" "}
                        <span className="desk-link-value">{main}</span>
                      </a>
                    </li>
                  )}
                  {group.desks.map((desk) => (
                    <li key={desk.slug}>
                      <DeskEntry desk={desk} headingLevel="h4" sharedLine={Boolean(shared)} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
