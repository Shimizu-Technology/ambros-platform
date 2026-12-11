// Rules for e2e/lighthouse/known-gaps.json (p3.02): the mobile performance runs that may score
// under 95 for now. The file may only ratchet up:
// - each floor sits within NOISE of the measured median (a floor further below is too loose),
// - a run at REMOVE_AT (96) or more loses its entry (the gate is then 95 for it),
// - against the base branch, floors only go up and entries only go away (no new or lowered gap).
// No dependencies, so the hygiene job runs check-gaps-vs-base.ts with plain Node.

export const MIN_SCORE = 95;
/**
 * How far a floor may sit under the measured median. Full runs moved a route's median by up to
 * 3 points (the Current promo member run: 93, 95, 92 before the HTTPS mock), so a tighter
 * window would leave no floor that every run can meet.
 */
export const NOISE = 3;
/**
 * An entry must go once its median reaches this. One point above MIN_SCORE on purpose: routes
 * right at the line measured 94 in one full run and 95 in the next, so "remove at 95" would fail
 * one run and, once removed, the next. An entry may stay while its run hovers at 95.
 */
export const REMOVE_AT = MIN_SCORE + 1;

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

/**
 * What's wrong with the gaps file given this run's medians. `fullRun` is false when the run was
 * filtered (LH_ONLY / LH_ROUTE): unmeasured entries are then left alone.
 */
export function gapProblems(gaps: Gaps, measured: Measured[], fullRun: boolean): string[] {
  const problems: string[] = [];
  const byKey = new Map(measured.map((m) => [m.key, m.performance]));
  for (const [key, gap] of Object.entries(gaps)) {
    if (!gap.why?.trim()) problems.push(`known-gaps.json: "${key}" needs a why.`);
    if (!Number.isInteger(gap.performance) || gap.performance >= MIN_SCORE) {
      problems.push(`known-gaps.json: "${key}" floor must be a whole number under ${MIN_SCORE}.`);
    }
    const score = byKey.get(key);
    if (score === undefined) {
      if (fullRun) problems.push(`known-gaps.json: "${key}" matches no Lighthouse run; remove it.`);
      continue;
    }
    if (score >= REMOVE_AT) {
      problems.push(
        `"${key}" now scores ${score}: remove it from known-gaps.json (gate is ${MIN_SCORE}).`,
      );
    } else if (score < gap.performance) {
      problems.push(`"${key}" scored ${score}, under its floor of ${gap.performance}.`);
    } else if (gap.performance < score - NOISE) {
      problems.push(
        `"${key}" scored ${score}: raise its floor in known-gaps.json from ${gap.performance} to ${score - NOISE}.`,
      );
    }
  }
  return problems;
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
  expectProblems(
    "floor within noise passes",
    gapProblems({ [k]: gap(89) }, [{ key: k, performance: 91 }], true),
    0,
  );
  expectProblems(
    "loose floor",
    gapProblems({ [k]: gap(87) }, [{ key: k, performance: 91 }], true),
    1,
  );
  expectProblems(
    "under floor",
    gapProblems({ [k]: gap(90) }, [{ key: k, performance: 89 }], true),
    1,
  );
  expectProblems(
    "at 95, inside the hysteresis",
    gapProblems({ [k]: gap(93) }, [{ key: k, performance: 95 }], true),
    0,
  );
  expectProblems(
    "reached 96",
    gapProblems({ [k]: gap(94) }, [{ key: k, performance: 96 }], true),
    1,
  );
  expectProblems("stale key", gapProblems({ [k]: gap(90) }, [], true), 1);
  expectProblems("stale key, filtered run", gapProblems({ [k]: gap(90) }, [], false), 0);
  expectProblems(
    "no why",
    gapProblems({ [k]: gap(90, " ") }, [{ key: k, performance: 91 }], true),
    1,
  );
  expectProblems(
    "floor at 95",
    gapProblems({ [k]: gap(95) }, [{ key: k, performance: 94 }], true),
    2,
  );
  expectProblems("base: unchanged", baseProblems({ [k]: gap(90) }, { [k]: gap(90) }), 0);
  expectProblems(
    "base: raised and removed",
    baseProblems({ [k]: gap(90), x: gap(89) }, { [k]: gap(92) }),
    0,
  );
  expectProblems("base: lowered", baseProblems({ [k]: gap(90) }, { [k]: gap(89) }), 1);
  expectProblems("base: added", baseProblems({ [k]: gap(90) }, { [k]: gap(90), y: gap(91) }), 1);
  expectProblems("base: no base file", baseProblems(null, { y: gap(91) }), 0);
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
