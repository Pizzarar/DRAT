import { describe, expect, it } from "vitest";
import { assumed, derived, stated, userSet, type Resolved } from "../src/resolved.js";
import { ID } from "./ids.js";

describe("Resolved<T>", () => {
  const bal = stated(100000, [{ kind: "balance", id: ID.visaBalance }], { label: "Visa balance" });
  const apr = stated(2400, [{ kind: "statement", id: ID.visaApr }, { kind: "balance", id: ID.visaBalance }]);
  const budget = userSet(5000, [{ kind: "override", id: ID.budget }]);

  it("derived() attaches math and the de-duplicated, stable union of input refs", () => {
    const d = derived(2038, "balance × APR ÷ 365 × days", [bal, apr, budget], { label: "Interest" });
    expect(d.source).toBe("derived");
    expect(d.math.formula).toBe("balance × APR ÷ 365 × days");
    expect(d.math.inputs).toEqual([bal, apr, budget]);
    expect(d.from).toEqual([
      { kind: "balance", id: ID.visaBalance },
      { kind: "statement", id: ID.visaApr },
      { kind: "override", id: ID.budget },
    ]);
    expect(d.label).toBe("Interest");
    expect(d.range).toBeUndefined();
  });
  it("same id under different kinds is not merged", () => {
    const a = stated(1, [{ kind: "txn", id: ID.txn1 }]);
    const b = stated(2, [{ kind: "fact", id: ID.txn1 }, { kind: "txn", id: ID.txn1 }]);
    expect(derived(3, "a + b", [a, b]).from).toEqual([
      { kind: "txn", id: ID.txn1 },
      { kind: "fact", id: ID.txn1 },
    ]);
  });
  it("assumed may have no from[]; range is an object", () => {
    const a = assumed(2000, { label: "APR (assumed: typical card rate)", range: { lo: 1500, hi: 3000 } });
    expect(a.from).toBeUndefined();
    expect(a.range).toEqual({ lo: 1500, hi: 3000 });
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
  });
  it("derived() rejects an empty formula", () => {
    expect(() => derived(1, " ", [])).toThrow();
  });
  it("type-level: derived without math does not compile", () => {
    // @ts-expect-error — the 'derived' member of the union requires `math`
    const bad: Resolved<number> = { value: 1, source: "derived" };
    const ok: Resolved<number> = { value: 1, source: "assumed" };
    const ok2: Resolved<number> = { value: 1, source: "derived", math: { formula: "1", inputs: [] } };
    expect([bad, ok, ok2].length).toBe(3);
  });
});
