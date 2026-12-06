export const monthOf = (isoDate: string): string => isoDate.slice(0, 7);

/** Shift a YYYY-MM key by n months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

const toUtc = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};

export const daysBetween = (fromIso: string, toIso: string): number =>
  Math.round((toUtc(toIso) - toUtc(fromIso)) / 86_400_000);

export function addDays(iso: string, n: number): string {
  return new Date(toUtc(iso) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Add calendar months, clamping the day to the target month's length. */
export function addCalendarMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const target = addMonths(`${y}-${String(m).padStart(2, '0')}`, n);
  const [ty, tm] = target.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return `${target}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
