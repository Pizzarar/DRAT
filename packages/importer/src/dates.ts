/** Platform-free ISO date helpers (UTC day arithmetic; never reads the clock). */

export function isoToDays(iso: string): number {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function daysToIso(days: number): string {
  return new Date(days * 86400000).toISOString().slice(0, 10);
}

/** Adds calendar months, clamping the day to the target month's length. */
export function addMonthsIso(iso: string, months: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1;
  const d = Number(iso.slice(8, 10));
  const total = y * 12 + m + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d, last);
  return `${String(ny).padStart(4, '0')}-${String(nm + 1).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

/** Adds calendar months, then uses `anchorDay` (clamped to the month length) so 31st-of-month
 *  schedules do not drift after a short month (Jan 31 -> Feb 28 -> Mar 31, not Mar 28). */
export function addMonthsAnchored(iso: string, months: number, anchorDay: number): string {
  const r = addMonthsIso(iso, months);
  const y = Number(r.slice(0, 4));
  const m = Number(r.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${r.slice(0, 8)}${String(Math.min(anchorDay, last)).padStart(2, '0')}`;
}
