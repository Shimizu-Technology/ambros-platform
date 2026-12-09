/**
 * Lockout links for the brand-division age gate. Shared by the React gate on
 * /brands/<division> and the prerendered /brands/beer|wine|liquor shells (vite.config.ts),
 * so a visitor who is locked out sees the same ways forward before and after React loads.
 * Plain data with no imports, so the Vite config can load it.
 */
export const DIVISION_LOCKOUT_LINKS = [
  { label: "Browse Open Portfolio", href: "/brands?category=non-alcoholic" },
  // The text-only desk directory is an open page, so it stays reachable from the gate.
  { label: "Who to contact", href: "/contact#who-to-contact" },
];
