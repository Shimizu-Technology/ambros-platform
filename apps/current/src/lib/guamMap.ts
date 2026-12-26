const clean = (text: string) => text.trim().replace(/\s+/g, " ");

export function guamMap(place: string, village?: string) {
  const name = clean(place).replace(/(?:^|\s*,\s*|\s+)Guam$/i, "");
  const area = clean(village ?? "");
  const addArea = area && !name.toLowerCase().includes(area.toLowerCase());
  const query = [name, addArea ? area : "", "Guam"].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
