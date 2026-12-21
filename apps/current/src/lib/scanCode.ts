import { legacyPayload, legacyScan, type Landing } from "./legacyCode";
import { normalizePrintedCode } from "./qrScan";
import { rewardsMode } from "./rewardsMode";

// Strip printed links before React starts. Only native Rewards restores a pending
// claim, and only in this tab. Reloading never extends its original deadline.
const STORAGE_KEY = "cg_pending_scan_v1";
const TTL = 10 * 60 * 1000;
let pendingCode: string | null = null;
let expiresAt = 0;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export function onPendingScanChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const SHORT_LINK_PATH = /^\/s\/([^/?#]+)\/?$/;

type ScanLocation = Landing;

export function scanCodeFromUrl(loc: ScanLocation): string | null {
  const legacy = legacyScan(loc);
  if (legacy !== null) return legacy;
  const scan = loc.pathname === "/scan" || loc.pathname === "/scan/";
  if (scan && !loc.hash.startsWith("#code="))
    return new URLSearchParams(loc.search).get("code")?.trim() ?? null;
  const raw = scan ? loc.hash.slice("#code=".length) : loc.pathname.match(SHORT_LINK_PATH)?.[1];
  if (raw === undefined) return null;
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export function captureScanCodeFromUrl(
  loc: ScanLocation = window.location,
  history: Pick<History, "replaceState"> = window.history,
): string | null {
  const code = scanCodeFromUrl(loc);
  if (code === null) {
    if (rewardsMode() === "native") restorePendingScan();
    else setPendingScanCode(null);
    return null;
  }
  history.replaceState(null, "", "/scan");
  setPendingScanCode(code || null);
  return pendingCode;
}

function canPersist(code: unknown): code is string {
  if (typeof code !== "string" || rewardsMode() !== "native") return false;
  return Boolean(legacyPayload(code) ?? normalizePrintedCode(code));
}

function restorePendingScan() {
  try {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    const { code, deadline } = JSON.parse(saved);
    if (
      canPersist(code) &&
      Number.isFinite(deadline) &&
      deadline > Date.now() &&
      deadline <= Date.now() + TTL
    ) {
      setPendingScanCode(code, deadline);
      return;
    }
  } catch {
    // Private browsing or invalid JSON. Never log the stored value.
  }
  setPendingScanCode(null);
}

export function peekPendingScanCode(): string | null {
  if (pendingCode && Date.now() >= expiresAt) setPendingScanCode(null);
  return pendingCode;
}

export function takePendingScanCode(): string | null {
  const code = peekPendingScanCode();
  setPendingScanCode(null);
  return code;
}

export function setPendingScanCode(code: string | null, deadline = Date.now() + TTL) {
  if (code && code === pendingCode && Date.now() < expiresAt) return;
  clearTimeout(expiryTimer);
  pendingCode = code;
  expiresAt = deadline;
  if (code)
    expiryTimer = setTimeout(() => setPendingScanCode(null), Math.max(0, deadline - Date.now()));
  try {
    if (canPersist(code)) {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ code, deadline }));
    } else {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // A blocked storage API still allows a claim in memory.
  }
  listeners.forEach((listener) => listener());
}
