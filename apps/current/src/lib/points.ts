const points = new Intl.NumberFormat("en-US");

export function formatPoints(value: number): string {
  return points.format(value);
}
