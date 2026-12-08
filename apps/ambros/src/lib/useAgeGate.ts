import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AGE_GATE_LOCKED_EVENT,
  AGE_GATE_PASSED_EVENT,
  AGE_GATE_STYLES,
  AMBROS_AGE_GATE_CONFIG,
  attachAgeGate,
  readAgeGateCookie,
  type AgeGateConfig,
  type AgeGateLink,
  type AgeGateState,
} from "@ambros/age-gate";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

export function ensureAgeGateStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("ambros-age-gate-styles")) return;
  const style = document.createElement("style");
  style.id = "ambros-age-gate-styles";
  style.textContent = AGE_GATE_STYLES;
  document.head.appendChild(style);
}

export interface UseAgeGateOptions {
  /** Whether the age gate should currently be enforced (mounted & #app marked inert if not verified). */
  active: boolean;
  /** Copy version from siteSettings.age_gate_copy_version. */
  copyVersion: number;
  /** Optional modal subtitle override. */
  subtitle?: string;
  /** Optional lockout redirect links override. */
  lockoutLinks?: AgeGateLink[];
  /** Called when age verification succeeds while active (or if already verified when activated). */
  onPassed?: () => void;
  /** Called when age verification locks out (under-21 submission). */
  onLocked?: () => void;
}

export interface UseAgeGateResult {
  ageGateState: AgeGateState;
  isVerified: boolean;
  readCurrentCookieState: () => AgeGateState;
}

export function useAgeGate({
  active,
  copyVersion,
  subtitle,
  lockoutLinks,
  onPassed,
  onLocked,
}: UseAgeGateOptions): UseAgeGateResult {
  const onPassedRef = useRef(onPassed);
  const onLockedRef = useRef(onLocked);
  onPassedRef.current = onPassed;
  onLockedRef.current = onLocked;

  const lockoutLinksKey = lockoutLinks ? JSON.stringify(lockoutLinks) : "";
  const gateConfig = useMemo<AgeGateConfig>(() => {
    const parsedLinks = lockoutLinksKey
      ? (JSON.parse(lockoutLinksKey) as AgeGateLink[])
      : undefined;
    return {
      ...AMBROS_AGE_GATE_CONFIG,
      copyVersion,
      isPreview: IS_PREVIEW,
      ...(subtitle !== undefined ? { subtitle } : {}),
      ...(parsedLinks !== undefined ? { lockoutLinks: parsedLinks } : {}),
    };
  }, [copyVersion, subtitle, lockoutLinksKey]);

  const [ageGateState, setAgeGateState] = useState<AgeGateState>(() =>
    typeof document !== "undefined"
      ? readAgeGateCookie(gateConfig.cookieName, gateConfig.copyVersion, document)
      : "pending",
  );

  const readCurrentCookieState = useCallback((): AgeGateState => {
    if (typeof document === "undefined") return ageGateState;
    const current = readAgeGateCookie(gateConfig.cookieName, gateConfig.copyVersion, document);
    if (current !== ageGateState) {
      setAgeGateState(current);
    }
    return current;
  }, [gateConfig.cookieName, gateConfig.copyVersion, ageGateState]);

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;

    const appRootId = gateConfig.appRootId ?? "app";
    const clearGateDom = () => {
      const existingGate = document.getElementById("age-gate");
      if (existingGate) existingGate.remove();
      const appRoot = document.getElementById(appRootId);
      if (appRoot) appRoot.removeAttribute("inert");
    };

    const currentCookieState = readAgeGateCookie(
      gateConfig.cookieName,
      gateConfig.copyVersion,
      document,
    );
    if (currentCookieState !== ageGateState) {
      setAgeGateState(currentCookieState);
    }

    if (!active) {
      clearGateDom();
      return;
    }

    if (currentCookieState === "ok") {
      clearGateDom();
      onPassedRef.current?.();
      return;
    }

    ensureAgeGateStyles();
    const controller = attachAgeGate(gateConfig);
    controller.open();

    const handlePassed = () => {
      setAgeGateState("ok");
      clearGateDom();
      onPassedRef.current?.();
    };

    const handleLocked = () => {
      setAgeGateState("restricted");
      onLockedRef.current?.();
    };

    window.addEventListener(AGE_GATE_PASSED_EVENT, handlePassed);
    window.addEventListener(AGE_GATE_LOCKED_EVENT, handleLocked);

    return () => {
      window.removeEventListener(AGE_GATE_PASSED_EVENT, handlePassed);
      window.removeEventListener(AGE_GATE_LOCKED_EVENT, handleLocked);
      controller.destroy();
      clearGateDom();
    };
  }, [active, ageGateState, gateConfig]);

  return {
    ageGateState,
    isVerified: ageGateState === "ok",
    readCurrentCookieState,
  };
}
