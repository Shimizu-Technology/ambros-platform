// Rules for e2e/lighthouse/known-gaps.json (p3.02): the mobile performance runs that may score
// under 95 for now. Scores move a few points from run to run, so only a regression or a
// loosened file fails; an improvement never does:
// - FAIL: a run's median sample is under its floor; against the PR's base commit, a floor goes
//   down or an entry is added (check-gaps-vs-base.ts); the file itself is malformed (no why, a
//   floor of 95 or more, a key that matches no run).
// - WARN (exit 0): a median clears its floor by more than WARN_MARGIN (raise the floor) or
//   reaches MIN_SCORE (remove the entry; the gate is then 95 for that run).
// Floors are the lowest CI median across at least 3 runs of one head, minus FLOOR_OFFSET. No dependencies, so the hygiene job runs
// check-gaps-vs-base.ts with plain Node.

export const MIN_SCORE = 95;
/** Floors sit this far under the lowest CI median across at least 3 runs of one head. */
export const FLOOR_OFFSET = 2;
/** The widest spread of one route's median across those CI runs (3 runs of 29d1ed9: 0-2). */
export const RUN_SPREAD = 2;
/**
 * How far a median may clear its floor before the runner asks for a higher floor: the floor
 * offset plus the normal run-to-run spread. Anything less is noise around the floor, and
 * "raise it" would point at a floor the next low run fails.
 */
export const WARN_MARGIN = FLOOR_OFFSET + RUN_SPREAD;

export interface KnownGap {
  performance: number;
  why: string;
}
export type Gaps = Record<string, KnownGap>;

/** A measured run: its key ("app route state formFactor") and median performance score. */
export interface Measured {
  key: string;
  performance: number;
}

export interface GapVerdict {
  /** Regressions and malformed entries: the runner exits 1. */
  failures: string[];
  /** Improvements worth acting on: printed and annotated, exit 0. */
  warnings: string[];
}

/**
 * Checks the gaps file against this run's medians. `fullRun` is false when the run was filtered
 * (LH_ONLY / LH_ROUTE): unmeasured entries are then left alone.
 */
export function gapVerdict(gaps: Gaps, measured: Measured[], fullRun: boolean): GapVerdict {
  const failures: string[] = [];
  const warnings: string[] = [];
  const byKey = new Map(measured.map((m) => [m.key, m.performance]));
  for (const [key, gap] of Object.entries(gaps)) {
    if (!gap.why?.trim()) failures.push(`known-gaps.json: "${key}" needs a why.`);
    if (!Number.isInteger(gap.performance) || gap.performance >= MIN_SCORE) {
      failures.push(`known-gaps.json: "${key}" floor must be a whole number under ${MIN_SCORE}.`);
    }
    const score = byKey.get(key);
    if (score === undefined) {
      if (fullRun) failures.push(`known-gaps.json: "${key}" matches no Lighthouse run; remove it.`);
      continue;
    }
    if (score < gap.performance) {
      failures.push(`"${key}" scored ${score}, under its floor of ${gap.performance}.`);
    } else if (score >= MIN_SCORE) {
      warnings.push(
        `"${key}" scored ${score}: remove it from known-gaps.json (the gate is then ${MIN_SCORE}).`,
      );
    } else if (score - gap.performance > WARN_MARGIN) {
      warnings.push(
        `"${key}" scored ${score}: raise its floor in known-gaps.json from ${gap.performance} to ${score - WARN_MARGIN} (or re-measure: lowest of 3 CI medians minus ${FLOOR_OFFSET}).`,
      );
    }
  }
  return { failures, warnings };
}

/**
 * Shape errors in a gaps object read from a file: every entry needs a floor that is a number
 * from 0 to 100 and a non-empty `why`. `where` names the copy (head file or base commit).
 */
export function invalidGaps(gaps: unknown, where: string): string[] {
  if (!gaps || typeof gaps !== "object" || Array.isArray(gaps)) {
    return [`${where}: "gaps" must be an object`];
  }
  const errors: string[] = [];
  for (const [key, entry] of Object.entries(gaps as Record<string, unknown>)) {
    const gap = entry as Partial<KnownGap> | null;
    if (!gap || typeof gap !== "object" || Array.isArray(gap)) {
      errors.push(`${where}: "${key}" must be an object`);
      continue;
    }
    const floor = gap.performance;
    if (typeof floor !== "number" || !Number.isFinite(floor) || floor < 0 || floor > 100) {
      errors.push(`${where}: "${key}" performance must be a number from 0 to 100`);
    }
    if (typeof gap.why !== "string" || !gap.why.trim()) {
      errors.push(`${where}: "${key}" needs a non-empty why`);
    }
  }
  return errors;
}

/** Changes the head copy makes against the base branch's copy that would loosen the gate. */
export function baseProblems(base: Gaps | null, head: Gaps): string[] {
  if (!base) return [];
  const problems: string[] = [];
  for (const [key, gap] of Object.entries(head)) {
    const before = base[key];
    if (!before) problems.push(`known-gaps.json adds "${key}": new gaps can't be added.`);
    else if (gap.performance < before.performance) {
      problems.push(
        `known-gaps.json lowers "${key}" from ${before.performance} to ${gap.performance}: floors only go up.`,
      );
    }
  }
  return problems;
}

/**
 * LH_SAMPLES as a sample count: a positive odd whole number, so one sample is the true median
 * (the runner reports that sample's scores and report). Unset means 5.
 */
export function parseSamples(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 5;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n % 2 === 0) {
    throw new Error(`LH_SAMPLES must be a positive odd whole number (got "${value}").`);
  }
  return n;
}

/** Fixture tests for the rules above; both entry points run them first. */
export function selfCheck(): string[] {
  const errors: string[] = [];
  const gap = (performance: number, why = "Synthetic reason.") => ({ performance, why });
  const expectProblems = (label: string, found: string[], count: number) => {
    if (found.length !== count) errors.push(`self-check ${label}: ${JSON.stringify(found)}`);
  };
  const k = "ambros / cold mobile";
  const verdict = (floor: number, score: number | null, full = true, why = "Synthetic reason.") =>
    gapVerdict(
      { [k]: { performance: floor, why } },
      score === null ? [] : [{ key: k, performance: score }],
      full,
    );
  const expectVerdict = (label: string, v: GapVerdict, fail: number, warn: number) => {
    if (v.failures.length !== fail || v.warnings.length !== warn) {
      errors.push(`self-check ${label}: ${JSON.stringify(v)}`);
    }
  };
  expectVerdict("at floor", verdict(89, 89), 0, 0);
  expectVerdict("within margin", verdict(89, 93), 0, 0);
  expectVerdict("clears floor by 5: warn, never fail", verdict(88, 93), 0, 1);
  expectVerdict("under floor: fail", verdict(90, 89), 1, 0);
  expectVerdict("reaches 95: warn", verdict(93, 95), 0, 1);
  expectVerdict("reaches 99: warn", verdict(88, 99), 0, 1);
  expectVerdict("stale key, full run: fail", verdict(90, null), 1, 0);
  expectVerdict("stale key, filtered run: ok", verdict(90, null, false), 0, 0);
  expectVerdict("no why: fail", verdict(90, 91, true, " "), 1, 0);
  expectVerdict("floor at 95: fail", verdict(95, 94), 2, 0);
  expectProblems("base: unchanged", baseProblems({ [k]: gap(90) }, { [k]: gap(90) }), 0);
  expectProblems(
    "base: raised and removed",
    baseProblems({ [k]: gap(90), x: gap(89) }, { [k]: gap(92) }),
    0,
  );
  expectProblems("base: lowered", baseProblems({ [k]: gap(90) }, { [k]: gap(89) }), 1);
  expectProblems("base: added", baseProblems({ [k]: gap(90) }, { [k]: gap(90), y: gap(91) }), 1);
  expectProblems("base: no base file", baseProblems(null, { y: gap(91) }), 0);
  expectProblems("shape: valid", invalidGaps({ [k]: gap(90) }, "t"), 0);
  expectProblems("shape: not an object", invalidGaps([], "t"), 1);
  expectProblems("shape: entry not an object", invalidGaps({ [k]: 90 }, "t"), 1);
  expectProblems(
    "shape: floor a string",
    invalidGaps({ [k]: { performance: "90", why: "x" } }, "t"),
    1,
  );
  expectProblems("shape: floor over 100", invalidGaps({ [k]: gap(101) }, "t"), 1);
  expectProblems("shape: floor under 0", invalidGaps({ [k]: gap(-1) }, "t"), 1);
  expectProblems("shape: floor NaN", invalidGaps({ [k]: gap(Number.NaN) }, "t"), 1);
  expectProblems("shape: why missing", invalidGaps({ [k]: { performance: 90 } }, "t"), 1);
  expectProblems("shape: why blank", invalidGaps({ [k]: gap(90, "  ") }, "t"), 1);
  const samples = (value: string | undefined) => {
    try {
      return parseSamples(value);
    } catch {
      return "error";
    }
  };
  for (const [value, expected] of [
    [undefined, 5],
    ["", 5],
    ["1", 1],
    ["5", 5],
    ["2", "error"],
    ["0", "error"],
    ["-3", "error"],
    ["3.5", "error"],
    ["three", "error"],
  ] as const) {
    if (samples(value) !== expected)
      errors.push(`self-check LH_SAMPLES=${value}: ${samples(value)}`);
  }
  return errors;
}
