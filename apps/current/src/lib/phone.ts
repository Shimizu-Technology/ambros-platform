/** "(671) 000-0000" while typing. The server normalizes to E.164 and decides what it accepts. */
export function formatPhone(value: string): string {
  const d = value.replace(/\D/g, "").replace(/^1/, "").slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

export const phoneDigits = (value: string) => value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

/** A complete 10-digit NANP number. */
export const phoneComplete = (value: string) => phoneDigits(value).length === 10;

/** What the API receives: +1 and ten digits. */
export const phoneForApi = (value: string) => `+1${phoneDigits(value)}`;
