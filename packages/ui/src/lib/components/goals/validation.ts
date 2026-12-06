import type { Cents, GoalPatch, IsoDate } from '../../rpc/types';

export interface GoalFormErrors {
  target?: string;
  targetDate?: string;
  monthly?: string;
}

export type GoalValidationResult =
  | { ok: true; patch: Required<GoalPatch> }
  | { ok: false; errors: GoalFormErrors };

export function centsToDollarInput(cents: Cents): string {
  const safe = Math.max(0, Math.round(cents));
  const whole = Math.floor(safe / 100);
  const frac = String(safe % 100).padStart(2, '0');
  return `${whole}.${frac}`;
}

/**
 * Parse a user-entered dollar string (e.g. "1200", "1,200.50", "$45.5") into integer cents
 * using string math (no floating-point rounding drift).
 */
export function parseDollarsToCents(
  raw: string,
  opts: { allowZero: boolean; fieldName: string },
): { ok: true; cents: Cents } | { ok: false; error: string } {
  const cleaned = raw.trim().replace(/^\$/, '').replace(/,/g, '').trim();
  if (cleaned.length === 0) {
    return { ok: false, error: `Enter a ${opts.fieldName.toLowerCase()}.` };
  }
  if (cleaned.startsWith('-')) {
    return { ok: false, error: `${opts.fieldName} cannot be negative.` };
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) {
    return {
      ok: false,
      error: `Enter ${opts.fieldName.toLowerCase()} in dollars and cents (for example 2500 or 250.50).`,
    };
  }
  const whole = Number(match[1]);
  const fracStr = (match[2] ?? '').padEnd(2, '0');
  const frac = Number(fracStr);
  const cents = whole * 100 + frac;

  if (!Number.isSafeInteger(cents)) {
    return { ok: false, error: `${opts.fieldName} is too large.` };
  }
  if (!opts.allowZero && cents <= 0) {
    return { ok: false, error: `${opts.fieldName} must be greater than $0.00.` };
  }
  return { ok: true, cents };
}

export function validateIsoDate(raw: string): { ok: true; date: IsoDate } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Enter a target date (YYYY-MM-DD).' };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'Target date must use YYYY-MM-DD format.' };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || month < 1 || month > 12 || day < 1) {
    return { ok: false, error: 'Enter a valid calendar date.' };
  }
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > maxDay) {
    return { ok: false, error: 'Enter a valid calendar date.' };
  }
  return { ok: true, date: trimmed };
}

export function validateGoalForm(input: {
  targetDollars: string;
  targetDate: string;
  monthlyDollars: string;
}): GoalValidationResult {
  const errors: GoalFormErrors = {};

  const targetRes = parseDollarsToCents(input.targetDollars, {
    allowZero: false,
    fieldName: 'Target amount',
  });
  if (!targetRes.ok) {
    errors.target = targetRes.error;
  }

  const dateRes = validateIsoDate(input.targetDate);
  if (!dateRes.ok) {
    errors.targetDate = dateRes.error;
  }

  const monthlyRes = parseDollarsToCents(input.monthlyDollars, {
    allowZero: true,
    fieldName: 'Monthly contribution',
  });
  if (!monthlyRes.ok) {
    errors.monthly = monthlyRes.error;
  }

  if (!targetRes.ok || !dateRes.ok || !monthlyRes.ok) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    patch: {
      targetCents: targetRes.cents,
      targetDate: dateRes.date,
      monthlyCents: monthlyRes.cents,
    },
  };
}

export function goalProgressPercent(savedCents: Cents, targetCents: Cents): number {
  if (targetCents <= 0 || savedCents <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((savedCents / targetCents) * 100)));
}
