import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import { ChipRow } from "./ChipRow";
import { OCEANIA_LAND_PATHS, type OceaniaLandGroup } from "../lib/oceaniaGeo";
import {
  DOT_PLACES,
  JOURNEY,
  PLACES,
  arcSegments,
  cameraFor,
  cameraKeyframes,
  cameraTransform,
  journeyKindFor,
  parseCameraTransform,
  project,
  toScreen,
  type Camera,
  type CameraLeg,
  type JourneyKind,
  type JourneyView,
} from "../lib/oceaniaJourney";
import {
  GuamVillageRouteMap,
  OceaniaPillRow,
  resolveMilestoneMapTarget,
} from "./GuamVillageRouteMap";

const LAND_GROUPS = Object.keys(OCEANIA_LAND_PATHS) as OceaniaLandGroup[];
const GUAM_VIEW_LABEL: Record<string, string> = {
  harmon: "Harmon, Guam",
  anigua: "Anigua, Guam",
  tamuning: "Tamuning, Guam",
};
const ISLAND_VIEW_LABEL: Partial<Record<JourneyKind, string>> = {
  samoa: "American Samoa",
  palau: "Palau",
  saipan: "Saipan",
  export: "Micronesia",
};
const ISLAND_VIEWS: ReadonlySet<JourneyView> = new Set(["guam", "saipan", "palau", "samoa"]);
const DEFAULT_SIZE = { w: 480, h: 360 };

function canAnimate(el: Element | null): el is Element & { animate: Element["animate"] } {
  return Boolean(el) && typeof (el as Element).animate === "function";
}

interface HeritageJourneyMapProps {
  milestones: PublicHistoryMilestone[];
  activeMilestone: PublicHistoryMilestone | null;
  onSelectMilestone: (index: number) => void;
  prefersReduced: boolean;
  /** The truck's drive time for this stop, so the camera lands as the truck (and crest) arrive. */
  moveMs: number;
}

/**
 * The heritage road's map panel: the Guam village map for Guam stops, and the Oceania journey
 * for the company, export and "today" stops. One camera move per stop, animating only
 * `transform` (the camera) and `opacity` (arc segments, labels, layer swap). Under
 * `prefers-reduced-motion` every stop is a cut straight to its settled view.
 */
export function HeritageJourneyMap({
  milestones,
  activeMilestone,
  onSelectMilestone,
  prefersReduced,
  moveMs,
}: HeritageJourneyMapProps) {
  const target = resolveMilestoneMapTarget(activeMilestone);
  // A stop on both maps (2014: Harmon HQ and SoPac) can show either view. The Guam pin and the
  // view toggle pick Guam; everything else shows the island view.
  const mixedStop = target.guamStops.length > 0 && target.oceaniaPills.length > 0;
  const [preferGuam, setPreferGuam] = useState<string | null>(null);
  const pendingGuamFor = useRef<string | null>(null);
  const activeSlug = activeMilestone?.era_slug ?? null;
  useEffect(() => {
    setPreferGuam(pendingGuamFor.current === activeSlug ? activeSlug : null);
    pendingGuamFor.current = null;
  }, [activeSlug]);
  const naturalKind = journeyKindFor(activeMilestone);
  // The pending pick is read during render too, so a Guam-pin selection never starts an
  // overseas move first.
  const wantsGuam =
    activeSlug !== null && (preferGuam === activeSlug || pendingGuamFor.current === activeSlug);
  const kind: JourneyKind =
    mixedStop && naturalKind !== "today" && wantsGuam ? "guam" : naturalKind;
  const spec = JOURNEY[kind];

  // A Guam village pin always leads to the Guam view, even for a stop also mapped overseas.
  const selectFromGuamMap = (index: number) => {
    const slug = milestones[index]?.era_slug ?? null;
    if (slug !== null && slug === activeSlug) {
      // Same stop: switch the view directly. A pending pick would never be consumed (the
      // milestone does not change) and would pin the map to Guam afterwards.
      pendingGuamFor.current = null;
      setPreferGuam(activeSlug);
      return;
    }
    pendingGuamFor.current = slug;
    onSelectMilestone(index);
  };

  // The island quick-jumps always lead to the island view, also for the stop already shown.
  const selectFromIslandPills = (index: number) => {
    const slug = milestones[index]?.era_slug ?? null;
    pendingGuamFor.current = null;
    if (slug !== null && slug === activeSlug) {
      setPreferGuam(null);
      return;
    }
    onSelectMilestone(index);
  };

  const showView = (view: "guam" | "island") => {
    pendingGuamFor.current = null;
    setPreferGuam(view === "guam" ? activeSlug : null);
  };

  const stageRef = useRef<HTMLDivElement | null>(null);
  const camRef = useRef<SVGGElement | null>(null);
  const dotsRef = useRef<SVGGElement | null>(null);
  const arcsRef = useRef<SVGGElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const animations = useRef<Animation[]>([]);
  const prevKind = useRef<JourneyKind>(kind);
  const camState = useRef<Camera | null>(null);

  const [size, setSize] = useState(DEFAULT_SIZE);
  const [layer, setLayer] = useState<"guam" | "oceania">(kind === "guam" ? "guam" : "oceania");
  const [settled, setSettled] = useState(true);
  const layerRef = useRef(layer);
  layerRef.current = layer;

  const finalCam = useMemo(() => cameraFor(spec.view, size.w, size.h), [spec.view, size]);

  const applyCam = (cam: Camera) => {
    camState.current = cam;
    if (camRef.current) camRef.current.style.transform = cameraTransform(cam);
  };

  const showDots = (view: JourneyView) => {
    if (dotsRef.current) dotsRef.current.style.opacity = ISLAND_VIEWS.has(view) ? "0" : "1";
  };

  const settleNow = () => {
    for (const anim of animations.current) anim.cancel();
    animations.current = [];
    applyCam(finalCam);
    showDots(spec.view);
    if (overlayRef.current) overlayRef.current.style.opacity = "1";
    arcsRef.current?.querySelectorAll("path").forEach((path) => {
      (path as SVGPathElement).style.opacity = "1";
    });
    setSettled(true);
  };

  // Track the stage size so the camera, labels and markers are laid out in real pixels.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 0 && h > 0) {
        setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A resize (or the first measurement) settles the current view without animating.
  useLayoutEffect(() => {
    settleNow();
    if (kind === "guam") setLayer("guam");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  // One camera move per stop.
  useLayoutEffect(() => {
    const from = prevKind.current;
    if (from === kind) return;
    prevKind.current = kind;

    const camEl = camRef.current;
    const animate = !prefersReduced && moveMs > 0 && canAnimate(camEl);

    // Where the camera is right now: mid-flight if a move is being interrupted, otherwise
    // where the last move settled (the inline style already holds the new destination).
    const inFlight = animations.current.some(
      (anim) =>
        anim.effect &&
        (anim.effect as KeyframeEffect).target === camEl &&
        anim.playState === "running",
    );
    let start: Camera =
      layerRef.current === "guam"
        ? cameraFor("guam", size.w, size.h)
        : ((inFlight && camEl ? parseCameraTransform(getComputedStyle(camEl).transform) : null) ??
          camState.current ??
          cameraFor("guam", size.w, size.h));
    for (const anim of animations.current) anim.cancel();
    animations.current = [];

    if (!animate || !camEl) {
      // Reduced motion (or no animation support): cut straight to the settled view.
      applyCam(finalCam);
      showDots(spec.view);
      if (overlayRef.current) overlayRef.current.style.opacity = "1";
      setLayer(kind === "guam" ? "guam" : "oceania");
      setSettled(true);
      return;
    }

    if (kind === "guam") {
      if (layerRef.current === "guam") return;
      // Fly back to Guam, then hand over to the Guam village map.
      if (overlayRef.current) overlayRef.current.style.opacity = "0";
      setSettled(false);
      const duration = Math.round(moveMs * 0.75);
      const anim = camEl.animate(
        cameraKeyframes(start, [{ to: finalCam, until: 1 }], size.w, size.h),
        {
          duration,
          easing: "linear",
          fill: "forwards",
        },
      );
      animations.current.push(anim);
      anim.onfinish = () => {
        applyCam(finalCam);
        anim.cancel();
        setLayer("guam");
        setSettled(true);
      };
      return;
    }

    if (layerRef.current === "guam") {
      start = cameraFor("guam", size.w, size.h);
      applyCam(start);
    }
    setLayer("oceania");
    setSettled(false);

    const region = cameraFor("region", size.w, size.h);
    const legs: CameraLeg[] = spec.viaRegion
      ? [
          { to: region, until: 0.4 },
          { to: region, until: 0.58 },
          { to: finalCam, until: 1 },
        ]
      : [{ to: finalCam, until: 1 }];
    const camAnim = camEl.animate(cameraKeyframes(start, legs, size.w, size.h), {
      duration: moveMs,
      easing: "linear",
      fill: "forwards",
    });
    animations.current.push(camAnim);
    camAnim.onfinish = () => {
      applyCam(finalCam);
      camAnim.cancel();
      setSettled(true);
    };

    // Island dots read in the wide views and fade out once the camera is on one island.
    const dots = dotsRef.current;
    if (dots && canAnimate(dots)) {
      const endOpacity = ISLAND_VIEWS.has(spec.view) ? 0 : 1;
      dots.style.opacity = String(endOpacity);
      animations.current.push(
        dots.animate(
          spec.viaRegion
            ? [
                { opacity: 1, offset: 0 },
                { opacity: 1, offset: 0.62 },
                { opacity: endOpacity, offset: 1 },
              ]
            : [{ opacity: 1 }, { opacity: endOpacity }],
          { duration: moveMs, easing: "linear" },
        ),
      );
    }

    // "Draw" each arc by fading its segments in from Guam outward.
    const segments = Array.from(arcsRef.current?.querySelectorAll("path") ?? []);
    const drawFrom = spec.viaRegion ? 0.26 : 0.5;
    const drawTo = spec.viaRegion ? 0.58 : 0.92;
    const perArc = new Map<string, SVGPathElement[]>();
    for (const seg of segments) {
      const key = seg.getAttribute("data-arc") ?? "";
      perArc.set(key, [...(perArc.get(key) ?? []), seg as SVGPathElement]);
    }
    for (const list of perArc.values()) {
      list.forEach((seg, i) => {
        if (!canAnimate(seg)) return;
        seg.style.opacity = "1";
        const delay = moveMs * (drawFrom + ((drawTo - drawFrom) * i) / Math.max(1, list.length));
        animations.current.push(
          seg.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 140,
            delay,
            fill: "backwards",
            easing: "ease-out",
          }),
        );
      });
    }

    // Labels and the branch-town pin appear once the camera has landed.
    const overlay = overlayRef.current;
    if (overlay && canAnimate(overlay)) {
      overlay.style.opacity = "1";
      animations.current.push(
        overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 220,
          // Labels use the destination's coordinates, so they appear only once the camera lands.
          delay: Math.round(moveMs),
          fill: "backwards",
          easing: "ease-out",
        }),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  // Switching to reduced motion mid-move cuts to the settled view.
  useEffect(() => {
    if (!prefersReduced) return;
    settleNow();
    setLayer(kind === "guam" ? "guam" : "oceania");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefersReduced]);

  useEffect(
    () => () => {
      for (const anim of animations.current) anim.cancel();
    },
    [],
  );

  const guam = project(PLACES.guam.lon, PLACES.guam.lat);
  const arcs = spec.arcs.map((arc) => ({
    key: arc.to,
    weight: arc.weight,
    segments: arcSegments(guam, project(PLACES[arc.to].lon, PLACES[arc.to].lat)),
  }));
  const labels = spec.labels.map((label) => {
    const at = toScreen(finalCam, project(PLACES[label.place].lon, PLACES[label.place].lat));
    return { ...label, ...at };
  });
  const headline = activeMilestone
    ? `${activeMilestone.year_label} · ${activeMilestone.stop_location}`
    : "1949 → Today";

  return (
    <div
      className="journey"
      data-reduced={prefersReduced ? "true" : "false"}
      data-testid="heritage-journey-map"
      data-journey-kind={kind}
      data-journey-view={spec.view}
      data-journey-layer={layer}
      data-journey-settled={settled ? "true" : "false"}
    >
      <div className="journey-layer" data-shown={layer === "guam"} inert={layer !== "guam"}>
        <GuamVillageRouteMap
          milestones={milestones}
          activeMilestone={activeMilestone}
          onSelectMilestone={selectFromGuamMap}
          prefersReduced={prefersReduced}
          showOceaniaPills={false}
        />
      </div>

      <div
        className="journey-layer"
        data-shown={layer === "oceania"}
        inert={layer !== "oceania"}
        data-testid="oceania-journey"
      >
        <div className="oc-head ambros-display text-[11px] font-semibold uppercase tracking-[0.16em] text-kraft-ink">
          <span>Western Pacific route</span>
          <span className="text-ink tabular-nums">{headline}</span>
        </div>
        <div className="oc-stage" ref={stageRef}>
          <svg
            className="oc-svg"
            viewBox={`0 0 ${size.w} ${size.h}`}
            role="img"
            aria-label={spec.ariaLabel}
            data-testid="oceania-map-svg"
          >
            <g
              ref={camRef}
              className="oc-cam"
              data-testid="oceania-camera"
              style={{ transform: cameraTransform(finalCam) }}
            >
              {LAND_GROUPS.map((group) => (
                <path
                  key={group}
                  d={OCEANIA_LAND_PATHS[group]}
                  className={`oc-land${spec.focus.includes(group) ? " is-focus" : ""}`}
                  vectorEffect="non-scaling-stroke"
                  data-land={group}
                />
              ))}
              <g ref={dotsRef} aria-hidden="true">
                {DOT_PLACES.map((place) => {
                  const p = project(PLACES[place].lon, PLACES[place].lat);
                  const on = place === "guam" || spec.labels.some((l) => l.place === place);
                  return (
                    <path
                      key={place}
                      d={`M${p.x.toFixed(1)},${p.y.toFixed(1)}h0.01`}
                      className={`oc-dot${on ? " is-on" : ""}`}
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })}
              </g>
              <g ref={arcsRef} aria-hidden="true">
                {arcs.map((arc) =>
                  arc.segments.map((d, i) => (
                    <path
                      key={`${kind}-${arc.key}-${i}`}
                      d={d}
                      data-arc={arc.key}
                      className={`oc-arc${arc.weight === "thin" ? " oc-arc--thin" : ""}`}
                      vectorEffect="non-scaling-stroke"
                    />
                  )),
                )}
              </g>
            </g>
          </svg>

          <div
            className="oc-overlay"
            ref={overlayRef}
            aria-hidden="true"
            data-testid="oceania-labels"
          >
            {labels.map((label) => (
              <span
                key={`${kind}-${label.place}`}
                className="oc-mark"
                style={{ left: `${label.left.toFixed(1)}px`, top: `${label.top.toFixed(1)}px` }}
                data-place={label.place}
              >
                <span className={`oc-pin${label.tone === "quiet" ? " oc-pin--quiet" : ""}`} />
                <span className="oc-label" data-side={label.side}>
                  {label.text}
                  {label.sub ? <small>{label.sub}</small> : null}
                </span>
              </span>
            ))}
          </div>
        </div>
        <p className="oc-credit">
          Coastlines: US Census Bureau TIGER/Line (Guam, Northern Mariana Islands, American Samoa)
          and Natural Earth (Palau, FSM, Marshall Islands). Public domain.
        </p>
      </div>

      <div className="journey-pills" style={{ gridArea: "2 / 1" }}>
        {mixedStop && naturalKind !== "today" ? (
          <ChipRow
            label="Map view for this stop"
            inset="18px"
            className="journey-views"
            activeKey={kind}
            testId="journey-view-toggle"
          >
            <button
              type="button"
              className="btn btn-secondary journey-view-btn"
              aria-pressed={kind === "guam"}
              onClick={() => showView("guam")}
            >
              {GUAM_VIEW_LABEL[target.guamStops[0] ?? ""] ?? "Guam"}
            </button>
            <button
              type="button"
              className="btn btn-secondary journey-view-btn"
              aria-pressed={kind !== "guam"}
              onClick={() => showView("island")}
            >
              {ISLAND_VIEW_LABEL[naturalKind] ?? "Island"}
            </button>
          </ChipRow>
        ) : null}
        <OceaniaPillRow
          milestones={milestones}
          activeTarget={target}
          onSelectMilestone={selectFromIslandPills}
        />
      </div>
    </div>
  );
}
