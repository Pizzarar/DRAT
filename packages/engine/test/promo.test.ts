import { describe, expect, it } from "vitest";
import { backInterestAtCliff, chargedApr, priorShadow, transferFee, validatePromo } from "../src/promo.js";
import { stated, userSet } from "../src/resolved.js";
import type { Debt } from "../src/types.js";
import { ID } from "./ids.js";

function debt(promo: Debt["promo"]): Debt {
  const d: Debt = {
    id: "visa",
    name: "Visa",
    balance: stated(100000, [{ kind: "balance", id: ID.visaBalance }]),
    apr: stated(2999, [{ kind: "statement", id: ID.visaApr }]),
    minPayment: { kind: "fixed", amountCents: 5000 },
  };
  if (promo) d.promo = promo;
  return d;
}

describe("promo rates", () => {
  it("deferred: 0% charged inside the window, standard APR outside", () => {
    const d = debt({ kind: "deferred", startMonth: "2027-01", endMonth: "2027-06" });
    expect(chargedApr(d, "2026-12")).toEqual({ apr: d.apr, promo: null });
    expect(chargedApr(d, "2027-01").apr.value).toBe(0);
    expect(chargedApr(d, "2027-01").promo).toBe("deferred");
    expect(chargedApr(d, "2027-06").apr.value).toBe(0);
    expect(chargedApr(d, "2027-07").apr.value).toBe(2999);
  });
  it("zero and reduced true promos", () => {
    expect(chargedApr(debt({ kind: "zero", startMonth: "2027-01", endMonth: "2027-03" }), "2027-02").apr.value).toBe(0);
    const red = debt({
      kind: "reduced",
      startMonth: "2027-01",
      endMonth: "2027-03",
      aprBps: stated(499, [{ kind: "statement", id: ID.promo }]),
    });
    expect(chargedApr(red, "2027-03").apr.value).toBe(499);
    expect(chargedApr(red, "2027-04").apr.value).toBe(2999);
    expect(() => validatePromo(debt({ kind: "reduced", startMonth: "2027-01", endMonth: "2027-03" }))).toThrow();
    expect(() => validatePromo(debt({ kind: "zero", startMonth: "2027-04", endMonth: "2027-03" }))).toThrow();
  });
  it("transfer fee only in startMonth, half-even on the opening balance", () => {
    const d = debt({
      kind: "zero",
      startMonth: "2027-01",
      endMonth: "2027-12",
      transferFeeBps: userSet(300, [{ kind: "override", id: ID.promo }]),
    });
    const opening = stated(123450, [{ kind: "balance", id: ID.visaBalance }]);
    // 123450 × 300 / 10000 = 3703.5 → 3704 (even)
    expect(transferFee(d, opening, "2027-01")?.value).toBe(3704);
    expect(transferFee(d, opening, "2027-01")?.source).toBe("derived");
    expect(transferFee(d, opening, "2027-02")).toBeNull();
  });
  it("back interest: Σ accruals when closing > 0, 0 when paid off, null off-cliff", () => {
    const d = debt({ kind: "deferred", startMonth: "2027-01", endMonth: "2027-03" });
    const acc = [stated(100, []), stated(200, []), stated(301, [])];
    expect(backInterestAtCliff(d, "2027-03", 1, acc)?.value).toBe(601);
    expect(backInterestAtCliff(d, "2027-03", 0, acc)?.value).toBe(0);
    expect(backInterestAtCliff(d, "2027-02", 1, acc)).toBeNull();
    const zero = debt({ kind: "zero", startMonth: "2027-01", endMonth: "2027-03" });
    expect(backInterestAtCliff(zero, "2027-03", 5000, acc)).toBeNull();
  });
  it("prior shadow: assumed $0 when a deferred promo began before the simulation", () => {
    const d = debt({ kind: "deferred", startMonth: "2026-10", endMonth: "2027-03" });
    const p = priorShadow(d, "2027-01");
    expect(p?.value).toBe(0);
    expect(p?.source).toBe("assumed");
    expect(priorShadow(debt({ kind: "deferred", startMonth: "2027-01", endMonth: "2027-03" }), "2027-01")).toBeNull();
  });
});
