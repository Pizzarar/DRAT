import type { Resolved } from '@clearpath/contract';
import type { Card } from '../../rpc/types';

export type AssumptionEditSpec =
  | {
      kind: 'card-apr';
      cardId: string;
      cardName: string;
      title: string;
      inputLabel: string;
      helperText: string;
      initialValue: string;
    }
  | {
      kind: 'card-min';
      cardId: string;
      cardName: string;
      title: string;
      inputLabel: string;
      helperText: string;
      initialValue: string;
    }
  | {
      kind: 'card-promo-end';
      cardId: string;
      cardName: string;
      title: string;
      inputLabel: string;
      helperText: string;
      initialValue: string;
    }
  | {
      kind: 'extra-budget';
      title: string;
      inputLabel: string;
      helperText: string;
      initialValue: string;
    }
  | {
      kind: 'card-custom';
      cards: Card[];
      title: string;
    };

function formatBpsInput(bps: unknown): string {
  const n = Number(bps);
  if (!Number.isFinite(n)) return '';
  return (n / 100).toFixed(2);
}

function formatCentsInput(cents: unknown): string {
  const n = Number(cents);
  if (!Number.isFinite(n)) return '';
  return (n / 100).toFixed(2);
}

export function resolveAssumptionTarget(
  target: Resolved<unknown>,
  cards: ReadonlyArray<Card>,
): AssumptionEditSpec {
  const targetLabel = target.label?.trim() ?? '';

  for (const card of cards) {
    if (card.apr === target || (targetLabel !== '' && card.apr.label === targetLabel)) {
      return {
        kind: 'card-apr',
        cardId: card.id,
        cardName: card.name,
        title: `Update ${card.name} APR`,
        inputLabel: `${card.name} APR (%)`,
        helperText: 'Enter the statement annual percentage rate, such as 18.99.',
        initialValue: formatBpsInput(target.value),
      };
    }

    if (
      card.minPayment === target ||
      (targetLabel !== '' && card.minPayment.label === targetLabel)
    ) {
      return {
        kind: 'card-min',
        cardId: card.id,
        cardName: card.name,
        title: `Update ${card.name} minimum payment`,
        inputLabel: `${card.name} minimum payment ($)`,
        helperText: 'Enter the scheduled minimum monthly payment in dollars.',
        initialValue: formatCentsInput(target.value),
      };
    }

    if (
      card.promo &&
      (card.promo.endsOn === target ||
        (targetLabel !== '' && card.promo.endsOn.label === targetLabel))
    ) {
      return {
        kind: 'card-promo-end',
        cardId: card.id,
        cardName: card.name,
        title: `Update ${card.name} promo end date`,
        inputLabel: `${card.name} promo end date`,
        helperText: 'Date the deferred-interest promotional period ends (YYYY-MM-DD).',
        initialValue: String(target.value ?? ''),
      };
    }
  }

  if (/extra monthly (payment|budget)/i.test(targetLabel)) {
    return {
      kind: 'extra-budget',
      title: 'Update extra monthly payment',
      inputLabel: 'Extra monthly payment ($)',
      helperText: 'Baseline monthly dollars available on top of minimum payments.',
      initialValue: formatCentsInput(target.value),
    };
  }

  return {
    kind: 'card-custom',
    cards: [...cards],
    title: targetLabel ? `Update ${targetLabel}` : 'Update assumed card value',
  };
}

export function isValidIsoCalendarDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}
