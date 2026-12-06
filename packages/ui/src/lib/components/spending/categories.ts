import { CATEGORY_LABELS } from '../../fixtures/data';
import type { CategorySpend, Cadence, Transaction } from '../../rpc/types';

export interface CategoryOption {
  id: string;
  label: string;
}

const DEFAULT_SPEND_CATEGORY_ORDER = [
  'housing',
  'groceries',
  'dining',
  'transport',
  'utilities',
  'subscriptions',
  'shopping',
  'health',
  'debt-payments',
] as const;

export function getCategoryLabel(categoryId: string | null): string {
  if (categoryId === null) return 'Uncategorized';
  return CATEGORY_LABELS[categoryId] ?? categoryId;
}

export function buildCategoryOptions(categories: ReadonlyArray<CategorySpend>): CategoryOption[] {
  const map = new Map<string, string>();
  for (const id of DEFAULT_SPEND_CATEGORY_ORDER) {
    map.set(id, CATEGORY_LABELS[id] ?? id);
  }
  for (const cat of categories) {
    if (cat.categoryId !== null && cat.categoryId !== 'income') {
      map.set(cat.categoryId, cat.label);
    }
  }
  return [...map.entries()].map(([id, label]) => ({ id, label }));
}

/** Matches spend inclusion rule: excludes transfers, income, and uncategorized inflows. */
export function isSpendTransaction(t: Transaction): boolean {
  return !t.isTransfer && t.categoryId !== 'income' && !(t.amountCents > 0 && t.categoryId === null);
}

export function formatCadence(cadence: Cadence): string {
  switch (cadence) {
    case 'weekly':
      return 'Weekly';
    case 'monthly':
      return 'Monthly';
    case 'yearly':
      return 'Yearly';
  }
}

export function sharePercent(partCents: number, totalCents: number): number {
  if (totalCents <= 0 || partCents <= 0) return 0;
  return Math.min(100, Math.round((partCents / totalCents) * 100));
}
