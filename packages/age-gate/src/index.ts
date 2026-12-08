export const AGE_GATE_MIN_AGE = 21;

export type AgeGateStatus = "pending" | "verified" | "locked";

export interface AgeGateConfig {
  minAge: number;
  storageKey: string;
  lockoutKey: string;
}

export const DEFAULT_AGE_GATE_CONFIG: AgeGateConfig = {
  minAge: AGE_GATE_MIN_AGE,
  storageKey: "ambros_age_gate_v1",
  lockoutKey: "ambros_age_gate_lockout_v1",
};
