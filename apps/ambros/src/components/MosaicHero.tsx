import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { layoutHeight, onLayoutResize } from "@ambros/ui-tokens";
import { Link } from "react-router-dom";
import { inferMediaFraming } from "./ArchivalMediaFrame";
import { useHydrated } from "../lib/hydration";
import type { PublicHeroMosaic } from "../lib/siteSettings";

/*
 * Mosaic hero, ported from mockups-v4/assets/hero-mosaic.js + site.js `pin()`.
 * Open-safe people and history photos fly from a scattered stack into a grid, then each tile
 * cross-fades to its slice of the hero photo until the grid is that photograph. Scroll drives
 * progress (pinned, lerp-smoothed); Play runs the same progress on a timer.
 *
 * The settled photo is the real page: it is what the prerender, no-JS, reduced-motion, short
 * screens (< 600px tall) and any data failure show. Tiles are created after first paint.
 */

export const MOSAIC_GRID = {
  desktop: { cols: 8, rows: 3 },
  tablet: { cols: 4, rows: 4 },
  phone: { cols: 3, rows: 4 },
} as const;
const MOSAIC_SEED = 1949;
const PLAY_MS = 3200;
const PHOTO_FADE_START = 0.93;
const PHOTO_OPAQUE = 0.98;
/** How long the hero waits for mosaic data before settling on the photo. */
const DATA_WAIT_MS = 2500;

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface MosaicHeroPhoto {
  url: string;
  alt: string;
  /** Known pixel size; when absent the mosaic waits for the image to load. */
  width?: number;
  height?: number;
}

export interface MosaicHeroProps {
  eyebrow: string;
  headline: string;
  lede: string;
  photo: MosaicHeroPhoto | null;
  /** undefined = still loading; null = unavailable (settle on the photo). */
  mosaic: PublicHeroMosaic | null | undefined;
  reducedMotionOverride?: boolean;
  /** Short visible caption under the settled photo; the photo's alt text stays on the <img>. */
  caption?: string | null;
}

interface TileState {
  el: HTMLDivElement;
  slice: HTMLElement;
  mem: HTMLElement;
  c: number;
  r: number;
  start: number;
  jx: number;
  jy: number;
  rot: number;
  s0: number;
  delay: number;
  fade: number;
  dx: number;
  dy: number;
  order: number;
}

export function MosaicHero({
  eyebrow,
  headline,
  lede,
  photo,
  mosaic,
  reducedMotionOverride,
  caption = null,
}: MosaicHeroProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const artRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLElement | null>(null);
  const photoRef = useRef<HTMLImageElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const playRef = useRef<HTMLButtonElement | null>(null);

  const tiles = (mosaic?.tiles ?? []).filter(
    (tile, index, all) =>
      tile.url !== photo?.url &&
      !/(^|\/)harmon-hq-front\./i.test(tile.object_key) &&
      all.findIndex((other) => other.url === tile.url || other.id === tile.id) === index,
  );
  const reduced = reducedMotionOverride ?? prefersReducedMotion();
  // A target photo that fails to load settles to the empty frame (never stuck "running").
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photoFailed = Boolean(photo && failedUrl === photo.url);
  // `running` = the mosaic owns the frame. Anything else is the settled photo.
  const startMode = () => {
    if (reduced || mosaic === null) return "settled";
    // Still loading: wait (the photo, if any, stays visible meanwhile).
    if (mosaic === undefined) return "waiting";
    if (!photo || tiles.length === 0) return "settled";
    return "running";
  };
  // The prerendered page shows the settled photo, so hydration starts there too.
  const hydrated = useHydrated();
  const startedRef = useRef(hydrated);
  const [mode, setMode] = useState<"waiting" | "running" | "settled">(() =>
    hydrated ? startMode() : "settled",
  );
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    setMode(startMode());
    // Once, right after hydration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Settle if the data never arrives, or arrives without usable tiles.
  useEffect(() => {
    if (mode !== "waiting") return;
    if (reduced || mosaic === null || (mosaic && (!photo || tiles.length === 0))) {
      setMode("settled");
      return;
    }
    if (mosaic && photo) {
      setMode("running");
      return;
    }
    const timer = window.setTimeout(() => setMode("settled"), DATA_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [mode, mosaic, photo, reduced, tiles.length]);

  // Short screens and reduced motion get the settled hero, which is the real page.
  useEffect(() => {
    if (mode !== "running") return;
    if (
      reduced ||
      !photo ||
      photoFailed ||
      tiles.length === 0 ||
      layoutHeight() < 600 ||
      typeof window.matchMedia !== "function"
    ) {
      setMode("settled");
    }
  }, [mode, reduced, photo, photoFailed, tiles.length]);

  // Turning on reduced motion settles the hero in every mode (waiting or running).
  useEffect(() => {
    if (typeof reducedMotionOverride === "boolean") return;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => {
      if (query.matches) setMode("settled");
    };
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, [reducedMotionOverride]);

  // Landscape phones and other short screens settle whenever the window gets that short.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => {
      if (layoutHeight() < 600) setMode("settled");
      else if (mode === "settled" && !photoFailed && !reduced && photo && tiles.length)
        setMode("running");
    };
    return onLayoutResize(onResize);
  }, [mode, photoFailed, reduced, photo, tiles.length]);

  const [photoReady, setPhotoReady] = useState(0);
  // Play shows only while something answers it.
  const [playable, setPlayable] = useState(false);
  const [formed, setFormed] = useState(false);
  useLayoutEffect(() => {
    // Name the finished photo before moving keyboard focus off the disappearing button.
    const play = playRef.current;
    if (!play) return;
    if (formed && document.activeElement === play) {
      frameRef.current?.focus({ preventScroll: true });
    }
    play.dataset.done = String(formed);
    play.tabIndex = formed ? -1 : 0;
  }, [formed]);
  const tileKey = tiles
    .map((t) => `${t.object_key}|${t.url}|${t.focal_point ?? ""}|${t.alt_text}`)
    .join(",");

  useEffect(() => {
    if (mode !== "running") return;
    if (reduced || layoutHeight() < 600 || typeof window.matchMedia !== "function") return;
    if (tiles.length === 0 || photoFailed) return;
    const root = rootRef.current;
    const stage = stageRef.current;
    const frame = artRef.current;
    const photoEl = photoRef.current;
    const layer = layerRef.current;
    if (!root || !stage || !frame || !photoEl || !layer || !photo) return;
    // A photo without known dimensions waits for its pixels before slicing; a broken one
    // settles the hero instead of leaving it pinned with nothing to show.
    if (!photo.width && !(photoEl.complete && photoEl.naturalWidth > 0)) {
      if (photoEl.complete && photoEl.currentSrc) {
        setFailedUrl(photo.url);
        return;
      }
      const retry = () => setPhotoReady((n) => n + 1);
      const fail = () => setFailedUrl(photo.url);
      photoEl.addEventListener("load", retry, { once: true });
      photoEl.addEventListener("error", fail, { once: true });
      return () => {
        photoEl.removeEventListener("load", retry);
        photoEl.removeEventListener("error", fail);
      };
    }

    let tileStates: TileState[] = [];
    let gridKey = "";

    const build = () => {
      const phone = window.matchMedia("(max-width: 699px)").matches;
      const grid = phone
        ? MOSAIC_GRID.phone
        : window.matchMedia("(max-width: 999px)").matches
          ? MOSAIC_GRID.tablet
          : MOSAIC_GRID.desktop;
      const W = frame.clientWidth;
      const Hh = frame.clientHeight;
      // Shrink the grid for a short collection instead of repeating portraits.
      const cols = Math.min(
        grid.cols,
        Math.max(1, Math.round(Math.sqrt((tiles.length * grid.cols) / grid.rows))),
        tiles.length,
      );
      const rows = Math.min(grid.rows, Math.floor(tiles.length / cols));
      const key = `${cols}x${rows}`;
      const rnd = seeded(MOSAIC_SEED);
      const total = cols * rows;

      // Cover math, matching the settled <img> (object-fit: cover + its object-position).
      const iw = photo.width || photoEl.naturalWidth || 2000;
      const ih = photo.height || photoEl.naturalHeight || 1496;
      const photoHeight = photoEl.clientHeight || Hh;
      const s = Math.max(W / iw, photoHeight / ih);
      const dw = iw * s;
      const dh = ih * s;
      const [px, py] = getComputedStyle(photoEl)
        .objectPosition.split(" ")
        .map((v) => parseFloat(v) / 100);
      const ox = (W - dw) * (Number.isFinite(px) ? px! : 0.5);
      const oy = (photoHeight - dh) * (Number.isFinite(py) ? py! : 0.5);
      const src = photoEl.currentSrc || photoEl.src;

      if (key !== gridKey) {
        gridKey = key;
        layer.textContent = "";
        tileStates = [];
        const startCells = [...Array(total).keys()].sort(() => rnd() - 0.5);
        for (let k = 0; k < total; k++) {
          const el = document.createElement("div");
          el.className = "tile";
          const slice = document.createElement("i");
          slice.className = "t-slice";
          const mem = document.createElement("i");
          mem.className = "t-mem";
          const p = tiles[k]!;
          // Only the founder stays above crossing tiles, including other portraits.
          const founder =
            /(?:^|[-_/])founder\./i.test(p.object_key) || /\bfounder\b/i.test(p.alt_text);
          if (founder) el.classList.add("tile--founder");
          if (
            founder ||
            inferMediaFraming(p.object_key).presentation === "print" ||
            /\bportrait\b/i.test(p.alt_text)
          ) {
            el.classList.add("tile--portrait");
          }
          const image = document.createElement("img");
          image.alt = "";
          image.decoding = "async";
          image.style.objectPosition = p.focal_point ?? "50% 10%";
          image.onload = () => {
            if (image.naturalHeight > image.naturalWidth) {
              image.style.objectPosition = (p.focal_point?.split(" ")[0] ?? "50%") + " 0%";
            }
          };
          // Only processed uploads have sibling WebPs (MediaProcessingJob.variant_keys).
          // Archive URLs may be single files and must be used as supplied.
          if (
            /^media\/\d{4}\/[\w-]+-large\.webp$/.test(p.object_key) &&
            p.url.endsWith("/" + p.object_key)
          ) {
            const stem = p.url.slice(0, -"-large.webp".length);
            image.sizes = `${100 / cols}vw`;
            image.srcset = `${stem}-thumb.webp 480w, ${stem}-medium.webp 1200w, ${p.url} 2400w`;
          }
          image.onerror = () => {
            if (image.srcset) {
              image.removeAttribute("srcset");
              return;
            }
            mem.hidden = true;
          };
          image.src = p.url;
          mem.append(image);
          el.append(slice, mem);
          layer.append(el);
          tileStates.push({
            el,
            slice,
            mem,
            c: k % cols,
            r: Math.floor(k / cols),
            start: startCells[k]!,
            jx: rnd() - 0.5,
            jy: rnd() - 0.5,
            rot: (rnd() - 0.5) * 14,
            s0: 0.7 + rnd() * 0.16,
            delay: rnd() * 0.2,
            fade: rnd(),
            dx: 0,
            dy: 0,
            order: 0,
          });
        }
      }
      for (const t of tileStates) {
        const x0 = Math.round((t.c * W) / cols);
        const x1 = Math.round(((t.c + 1) * W) / cols);
        const y0 = Math.round((t.r * Hh) / rows);
        const y1 = Math.round(((t.r + 1) * Hh) / rows);
        const w = x1 - x0;
        const h = y1 - y0;
        Object.assign(t.el.style, {
          left: `${x0}px`,
          top: `${y0}px`,
          width: `${w}px`,
          height: `${h}px`,
        });
        Object.assign(t.slice.style, {
          backgroundImage: `url("${src.replace(/"/g, "%22")}")`,
          backgroundSize: `${dw.toFixed(1)}px ${dh.toFixed(1)}px`,
          backgroundPosition: `${(ox - x0).toFixed(1)}px ${(oy - y0).toFixed(1)}px`,
        });
        // Scattered start: each tile begins near a different, jittered cell, tilted and smaller.
        const sc = t.start % cols;
        const sr = Math.floor(t.start / cols);
        const sx = clamp((sc + 0.5 + t.jx * 0.14) * (W / cols), w / 2, W - w / 2);
        const sy = clamp((sr + 0.5 + t.jy * 0.14) * (Hh / rows), h / 2, Hh - h / 2);
        t.dx = sx - (x0 + w / 2);
        t.dy = sy - (y0 + h / 2);
        // Tiles cross-fade into the photo in a loose diagonal sweep.
        t.order = ((t.c / cols + t.r / rows) / 2) * 0.7 + t.fade * 0.3;
      }
    };

    let lastP = -1;
    let lastDone: boolean | undefined;
    const draw = (p: number) => {
      if (p === lastP) return;
      lastP = p;
      const done = p >= PHOTO_OPAQUE;
      // Fade the mosaic off the already painted photo. Never swap two layers
      // from transparent to hidden on the same scroll frame.
      layer.style.opacity = String(
        1 - clamp((p - PHOTO_FADE_START) / (PHOTO_OPAQUE - PHOTO_FADE_START)),
      );
      if (done !== lastDone) {
        lastDone = done;
        setFormed(done);
      }
      root.dataset.progress = p.toFixed(3);
      root.classList.toggle("is-formed", done);
      if (done) return;
      const gap = lerp(0.9, 1, easeInOut(clamp((p - 0.78) / 0.15)));
      for (const t of tileStates) {
        const e = easeInOut(clamp((p - t.delay) / 0.44));
        const k = 1 - e;
        const sc = lerp(t.s0, gap, e);
        t.el.style.transform = `translate3d(${(t.dx * k).toFixed(1)}px,${(t.dy * k).toFixed(1)}px,0) rotate(${(t.rot * k).toFixed(2)}deg) scale(${sc.toFixed(4)})`;
        t.mem.style.opacity = String(1 - clamp((p - 0.42 - t.order * 0.32) / 0.14));
      }
    };

    root.classList.add("is-pinned");
    build();

    // ----- pin(): scroll drives progress, lerp-smoothed (GBC ShotHero) -----
    let top = 0;
    let span = 1;
    const measure = () => {
      const hdr = document.querySelector<HTMLElement>("[data-header]");
      const h = hdr ? hdr.offsetHeight : 0;
      top = root.getBoundingClientRect().top + window.scrollY - h;
      // A taller sticky stage has less travel inside the same page spacer.
      span = Math.max(1, root.offsetHeight - stage.offsetHeight);
    };
    measure();
    const fromScroll = () => clamp((window.scrollY - top) / span);

    let current = fromScroll();
    let target = current;
    let raf = 0;
    let last = 0;
    let run: { from: number; t0: number; ms: number } | null = null;
    let jumpedTo: number | null = null;
    // Where Play parked the page, until the visitor scrolls away from it.
    let playEnd: number | null = null;
    const play = playRef.current;

    // Keep touch scrolling close to the finger while smoothing small steps.
    const smoothingMs = window.matchMedia("(pointer: coarse)").matches ? 60 : 150;
    const tick = (time: number) => {
      const dt = last ? Math.min(64, time - last) : 16;
      last = time;
      if (run) {
        const t = clamp((time - run.t0) / run.ms);
        current = lerp(run.from, 1, easeInOut(t));
        if (t >= 1) run = null;
      } else {
        current += (target - current) * (1 - Math.exp(-dt / smoothingMs));
        if (Math.abs(target - current) < 0.0005) current = target;
      }
      draw(current);
      raf = run || current !== target ? requestAnimationFrame(tick) : 0;
      if (!raf) last = 0;
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onScroll = () => {
      if (jumpedTo !== null && Math.abs(window.scrollY - jumpedTo) < 2) {
        jumpedTo = null;
        return;
      }
      jumpedTo = null;
      if (playEnd !== null && Math.abs(window.scrollY - playEnd) >= 2) playEnd = null;
      target = fromScroll();
      // Scrolling back into the pinned stretch hands progress back to the scroll position.
      if (run && target < 1) run = null;
      // A fling can leave the pin before the smoothed progress catches up.
      if (!run && (target === 1 || target === 0)) {
        current = target;
        draw(current);
      }
      kick();
    };
    let size = `${frame.clientWidth}x${frame.clientHeight}`;
    const onResize = () => {
      if (layoutHeight() < 600) {
        setMode("settled");
        return;
      }
      measure();
      // Toolbars moving changes the pin's length. Keep a Play-parked page on the new end so
      // the run finishes flush and the next scroll unpins straight away.
      if (playEnd !== null && Math.abs(window.scrollY - playEnd) < 2) {
        const end = Math.round(top + span);
        if (end !== playEnd) {
          playEnd = end;
          jumpedTo = end;
          window.scrollTo({ top: end, behavior: "instant" as ScrollBehavior });
        }
      }
      const now = `${frame.clientWidth}x${frame.clientHeight}`;
      if (now !== size) {
        size = now;
        build();
        lastP = -1;
      }
      target = run ? 1 : fromScroll();
      if (!run && (target === 1 || target === 0)) current = target;
      draw(current);
      kick();
    };
    const onPlay = () => {
      if (run || current >= PHOTO_OPAQUE) return;
      run = { from: current, t0: performance.now(), ms: PLAY_MS * (1 - current) + 200 };
      target = 1;
      // Move to the end of the pinned stretch, where a scrolled run would finish. The stage is
      // pinned there, so nothing visibly jumps, and the next scroll moves the page right away.
      measure();
      const end = Math.round(top + span);
      if (window.scrollY < end) {
        playEnd = end;
        jumpedTo = end;
        window.scrollTo({ top: end, behavior: "instant" as ScrollBehavior });
      }
      kick();
    };
    const reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onReduce = () => {
      if (reduceQuery.matches) setMode("settled");
    };

    draw(current);
    frame.addEventListener("click", onPlay);
    play?.addEventListener("click", onPlay);
    setPlayable(true);
    window.addEventListener("scroll", onScroll, { passive: true });
    const unsubscribe = onLayoutResize(onResize);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    ro?.observe(frame);
    // Refit the same tile elements and slices when browser bars change the frame.
    ro?.observe(stage);
    reduceQuery.addEventListener?.("change", onReduce);

    return () => {
      setPlayable(false);
      if (raf) cancelAnimationFrame(raf);
      frame.removeEventListener("click", onPlay);
      play?.removeEventListener("click", onPlay);
      window.removeEventListener("scroll", onScroll);
      unsubscribe();
      ro?.disconnect();
      reduceQuery.removeEventListener?.("change", onReduce);
      root.classList.remove("is-pinned", "is-formed");
      delete root.dataset.progress;
      layer.style.opacity = "";
      layer.textContent = "";
    };
    // tileKey captures every tile change; photo url captures a new target photo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, tileKey, photo?.url, photoReady]);

  const settled = mode === "settled";
  const showPhoto = Boolean(photo) && !photoFailed;

  return (
    <section
      ref={rootRef}
      id="top"
      className={`hero hero--mosaic${settled ? " is-settled no-play" : ""}`}
      aria-labelledby="hero-title"
      data-testid="mosaic-hero"
      data-hero-state={mode}
      data-tile-count={tiles.length}
    >
      <div className="hero-stage" ref={stageRef}>
        <div className="wrap hero-copy">
          <div className="hero-head">
            <p className="kicker">{eyebrow}</p>
            <h1 className="h1" id="hero-title">
              {headline}
            </h1>
          </div>
          <div className="hero-side">
            <div className="hero-intro">
              <p className="hero-lede">{lede}</p>
              {!/distribute to stores, bars and hotels/i.test(lede) && (
                <p className="hero-distribution">We distribute to stores, bars and hotels.</p>
              )}
            </div>
            <div className="actions">
              <Link className="btn btn-primary" to="/brands">
                See our brands
              </Link>
              <Link className="btn btn-secondary" to="/about">
                Our story
              </Link>
            </div>
          </div>
        </div>
        <figure
          className={`hero-frame${showPhoto ? "" : " hero-frame--empty"}`}
          ref={frameRef}
          tabIndex={-1}
          aria-label={
            playable && !formed
              ? "Photo mosaic"
              : caption?.trim() || photo?.alt.trim() || "Photo mosaic"
          }
          data-testid="mosaic-hero-frame"
        >
          <div className="hero-art" ref={artRef}>
            {showPhoto && photo ? (
              <img
                ref={photoRef}
                className="hero-photo"
                src={photo.url}
                alt={photo.alt}
                width={photo.width}
                height={photo.height}
                fetchPriority="high"
                decoding="async"
                onError={() => setFailedUrl(photo.url)}
                data-testid="mosaic-hero-photo"
              />
            ) : null}
            <div className="mosaic" ref={layerRef} aria-hidden="true" />
          </div>
        </figure>
        <div className="wrap hero-strip">
          <p className="hero-cap" data-testid="mosaic-hero-caption">
            {playable && !formed ? "Scroll to assemble ↓" : showPhoto ? caption?.trim() : ""}
          </p>
          <button ref={playRef} className="play" type="button" hidden={!playable}>
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M1 .8v10.4L11 6z" fill="currentColor" />
            </svg>
            Play mosaic
          </button>
        </div>
      </div>
    </section>
  );
}
