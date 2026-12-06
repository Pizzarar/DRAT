/**
 * Promotional rates.
 *
 * - deferred: 0% is charged during startMonth..endMonth, while "shadow" interest
 *   accrues each promo month at the debt's standard APR on the same basis as
 *   normal interest (ADB with txns, else opening balance), rounded once per
 *   month. At the END of endMonth, after that month's payment: if the closing
 *   balance is > 0, ALL accrued shadow interest posts as back interest in
 *   endMonth's row; if the closing balance is 0, back interest is 0.
 * - zero / reduced: true promos. The promo APR (0 or `aprBps`) applies until
 *   endMonth; never any back interest.
 * - transferFeeBps: a one-time fee on startMonth's opening balance, posted in
 *   startMonth when that month is inside the simulation.
 */
import { compareMonths, isValidMonth, type Month } from "./calendar.js";
import { addCents, applyBps, assertNonNegativeBps, assertNonNegativeCents, type Bps, type Cents } from "./money.js";
import { assumed, derived, type Resolved } from "./resolved.js";
import type { Debt, Promo, PromoKind } from "./types.js";

export function validatePromo(debt: Debt): void {
  const p = debt.promo;
  if (p === undefined) return;
  if (!isValidMonth(p.startMonth) || !isValidMonth(p.endMonth)) {
    throw new RangeError(`debt ${debt.id}: promo months must be YYYY-MM`);
  }
  if (compareMonths(p.startMonth, p.endMonth) > 0) {
    throw new RangeError(`debt ${debt.id}: promo startMonth is after endMonth`);
  }
  if (p.kind === "reduced") {
    if (p.aprBps === undefined) throw new RangeError(`debt ${debt.id}: reduced promo needs aprBps`);
    assertNonNegativeBps(p.aprBps.value, `debt ${debt.id} promo APR`);
  }
  if (p.transferFeeBps !== undefined) assertNonNegativeBps(p.transferFeeBps.value, `debt ${debt.id} transfer fee`);
  if (p.shadowAccruedBefore !== undefined) {
    assertNonNegativeCents(p.shadowAccruedBefore.value, `debt ${debt.id} prior shadow interest`);
  }
}

export function promoActive(promo: Promo | undefined, month: Month): promo is Promo {
  return (
    promo !== undefined && compareMonths(promo.startMonth, month) <= 0 && compareMonths(month, promo.endMonth) <= 0
  );
}

export interface ChargedRate {
  /** APR actually charged this cycle. */
  apr: Resolved<Bps>;
  promo: PromoKind | null;
}

/** The APR charged on `debt` in `month`, accounting for an active promo. */
export function chargedApr(debt: Debt, month: Month): ChargedRate {
  const p = debt.promo;
  if (!promoActive(p, month)) return { apr: debt.apr, promo: null };
  switch (p.kind) {
    case "zero":
      return {
        apr: derived(0, `0% promotional APR through ${p.endMonth} (true 0%: no back interest)`, [], {
          label: `${debt.name} promo APR`,
        }),
        promo: "zero",
      };
    case "reduced":
      return { apr: p.aprBps!, promo: "reduced" };
    case "deferred":
      return {
        apr: derived(
          0,
          `deferred-interest promo through ${p.endMonth}: 0% charged; interest accrues at the standard APR and posts if a balance remains at the end`,
          [debt.apr],
          { label: `${debt.name} promo APR` },
        ),
        promo: "deferred",
      };
  }
}

/** One-time balance-transfer fee in promo.startMonth, else null. */
export function transferFee(debt: Debt, opening: Resolved<Cents>, month: Month): Resolved<Cents> | null {
  const p = debt.promo;
  if (p?.transferFeeBps === undefined || p.startMonth !== month) return null;
  const value = applyBps(Math.max(0, opening.value), p.transferFeeBps.value);
  return derived(value, "balance transferred × transfer fee %", [opening, p.transferFeeBps], {
    label: `${debt.name} transfer fee`,
  });
}

/**
 * Shadow interest accrued before the simulation's first month, for a deferred
 * promo that started earlier. Null when not applicable. Unknown → assumed $0.
 */
export function priorShadow(debt: Debt, simStart: Month): Resolved<Cents> | null {
  const p = debt.promo;
  if (p?.kind !== "deferred" || compareMonths(p.startMonth, simStart) >= 0) return null;
  if (compareMonths(p.endMonth, simStart) < 0) return null; // promo already over
  return (
    p.shadowAccruedBefore ??
    assumed(0, {
      label: `${debt.name} deferred interest accrued before ${simStart} (unknown, assumed $0)`,
    })
  );
}

/**
 * Back interest at a deferred promo's cliff. Null unless `month` is the
 * deferred promo's endMonth. `accruals` are the shadow-interest postings
 * (including any prior-to-simulation amount) in order.
 */
export function backInterestAtCliff(
  debt: Debt,
  month: Month,
  closingCents: Cents,
  accruals: readonly Resolved<Cents>[],
): Resolved<Cents> | null {
  const p = debt.promo;
  if (p?.kind !== "deferred" || p.endMonth !== month) return null;
  const label = `${debt.name} deferred interest at promo end`;
  if (closingCents > 0) {
    let sum = 0;
    for (const a of accruals) sum = addCents(sum, a.value, `${debt.id} deferred interest`);
    return derived(sum, `Σ shadow interest accrued ${p.startMonth}..${p.endMonth} (balance > 0 at promo end)`, [...accruals], {
      label,
    });
  }
  return derived(0, `balance paid off by ${p.endMonth}: accrued shadow interest is waived`, [...accruals], { label });
}
