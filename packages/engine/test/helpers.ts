import { stated, userSet } from "../src/resolved.js";
import type { Debt, MinPaymentRule, Plan, Promo } from "../src/types.js";
import { uuid7 } from "./ids.js";

let n = 1000;
const nextId = () => uuid7(n++);

export function card(
  id: string,
  balanceCents: number,
  aprBps: number,
  minPayment: MinPaymentRule = { kind: "fixed", amountCents: 5000 },
  promo?: Promo,
): Debt {
  const d: Debt = {
    id,
    name: id,
    balance: stated(balanceCents, [{ kind: "balance", id: nextId() }], { label: `${id} balance` }),
    apr: stated(aprBps, [{ kind: "statement", id: nextId() }], { label: `${id} APR` }),
    minPayment,
  };
  if (promo) d.promo = promo;
  return d;
}

export function plan(budgetCents: number, order: string[] = []): Plan {
  return { monthlyBudget: userSet(budgetCents, [{ kind: "override", id: nextId() }], { label: "Monthly budget" }), order };
}

/** Deterministic PRNG (mulberry32). Tests only. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every object with source 'derived' reachable from `root`. */
export function collectDerived(root: unknown): Array<{ source: string; math?: { formula?: unknown; inputs?: unknown } }> {
  const out: Array<{ source: string; math?: { formula?: unknown; inputs?: unknown } }> = [];
  const seen = new Set<object>();
  const walk = (v: unknown) => {
    if (v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    const o = v as Record<string, unknown>;
    if (o.source === "derived") out.push(o as never);
    for (const k of Object.keys(o)) walk(o[k]);
  };
  walk(root);
  return out;
}
