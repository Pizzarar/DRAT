import {
  isDerived,
  type Resolved,
  type ResolvedSource,
} from '@clearpath/contract';
import { refKey } from '../rpc/resolved';

export type NumKind = 'money' | 'date' | 'percent' | 'count';
export type DisplayKind = NumKind | 'bps' | 'text';

const USD_FORMAT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const NUM_FORMAT = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
});

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export const SOURCE_LABELS: Record<ResolvedSource, string> = {
  statement: 'Statement',
  user: 'User',
  derived: 'Derived',
  assumed: 'Assumed',
};

export const SOURCE_DESCRIPTIONS: Record<ResolvedSource, string> = {
  statement: 'Imported from statement data',
  user: 'Entered or edited by you',
  derived: 'Calculated from the inputs below',
  assumed: 'Assumed default — review or adjust if needed',
};

export function formatIsoDate(iso: string): string {
  const fullMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (fullMatch) {
    const year = Number(fullMatch[1]);
    const month = Number(fullMatch[2]);
    const day = Number(fullMatch[3]);
    const mName = MONTH_SHORT[month - 1];
    if (mName && day >= 1 && day <= 31) {
      return `${mName} ${day}, ${year}`;
    }
  }
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(iso);
  if (monthMatch) {
    const year = Number(monthMatch[1]);
    const month = Number(monthMatch[2]);
    const mName = MONTH_SHORT[month - 1];
    if (mName) {
      return `${mName} ${year}`;
    }
  }
  return iso;
}

/**
 * Collapse -0 and values that round to 0 at 2 decimal places to +0
 * so Intl.NumberFormat never emits "-$0.00", "-0%", or "-0".
 */
function normalizeZero2dp(val: number): number {
  if (val === 0 || Math.round(Math.abs(val) * 100) === 0) {
    return 0;
  }
  return val;
}

export function formatScalar(
  raw: unknown,
  kind: DisplayKind,
  label?: string,
): string {
  if (kind === 'text') {
    return String(raw ?? '');
  }
  if (kind === 'date') {
    return formatIsoDate(String(raw ?? ''));
  }
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) {
    return String(raw ?? '');
  }
  if (kind === 'money') {
    return USD_FORMAT.format(normalizeZero2dp(n / 100));
  }
  if (kind === 'bps') {
    return `${NUM_FORMAT.format(normalizeZero2dp(n / 100))}%`;
  }
  if (kind === 'percent') {
    const divisor = label && /\bbps\b/i.test(label) ? 100 : 1;
    return `${NUM_FORMAT.format(normalizeZero2dp(n / divisor))}%`;
  }
  return NUM_FORMAT.format(normalizeZero2dp(n));
}

export function formatResolvedValue(
  item: Resolved<unknown>,
  kind: DisplayKind,
): string {
  return item.label !== undefined
    ? formatScalar(item.value, kind, item.label)
    : formatScalar(item.value, kind);
}

export function formatResolvedRange(
  item: Resolved<unknown>,
  kind: DisplayKind,
): string | null {
  if (!item.range) return null;
  const lo =
    item.label !== undefined
      ? formatScalar(item.range.lo, kind, item.label)
      : formatScalar(item.range.lo, kind);
  const hi =
    item.label !== undefined
      ? formatScalar(item.range.hi, kind, item.label)
      : formatScalar(item.range.hi, kind);
  return `${lo} to ${hi}`;
}

/**
 * Infer how a math.inputs entry should be formatted when drilling down inside MathPopover,
 * since Resolved<unknown> does not carry an explicit display kind.
 */
export function inferInputKind(
  input: Resolved<unknown>,
  parentKind: DisplayKind,
): DisplayKind {
  if (typeof input.value === 'string') {
    if (/^\d{4}-\d{2}(-\d{2})?$/.test(input.value)) {
      return 'date';
    }
    return 'text';
  }
  if (typeof input.value === 'number') {
    const lbl = input.label ?? '';
    if (/\bbps\b/i.test(lbl)) return 'bps';
    if (/%|percent|\bapr\b|\brate\b/i.test(lbl)) return 'percent';
    if (/(payments?\s+to\s+payoff|months?\s+left|days?\s+left|remaining\s+months?|\bcount\b)$/i.test(lbl)) {
      return 'count';
    }
    if (/\b(balance|payment|minimum|limit|interest|accrued|charge|cost|saved|target|contribution|needed|budget|spending|extra|over\s+usual|median)\b|\$/i.test(lbl)) {
      return 'money';
    }
    if (parentKind === 'count') return 'count';
    return 'money';
  }
  return 'text';
}

/**
 * Input naming order per spec:
 * 1. r.label
 * 2. describe label of from[0]
 * 3. r.math.formula (when derived)
 */
export function resolveDisplayName(
  item: Resolved<unknown>,
  described: Record<string, string>,
): string {
  if (item.label && item.label.trim().length > 0) {
    return item.label;
  }
  if (item.from && item.from.length > 0) {
    const firstRef = item.from[0];
    if (firstRef) {
      const key = refKey(firstRef);
      if (described[key]) {
        return described[key];
      }
    }
  }
  if (isDerived(item) && item.math.formula.trim().length > 0) {
    return item.math.formula;
  }
  if (item.from && item.from.length > 0) {
    const firstRef = item.from[0];
    if (firstRef) {
      return `${firstRef.kind}:${firstRef.id}`;
    }
  }
  return 'Value';
}
