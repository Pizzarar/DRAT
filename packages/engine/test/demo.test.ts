import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderReport, validateFixture, type DemoFixture } from "../demo/report.js";
import { stated, userSet } from "../src/index.js";

const ENGINE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TSX_BIN = join(ENGINE_ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");

function loadFixture(fileName: string): DemoFixture {
  const raw: unknown = JSON.parse(readFileSync(join(ENGINE_ROOT, "fixtures", fileName), "utf8"));
  return validateFixture(raw);
}

describe("demo fixtures + renderReport (E7)", () => {
  it("promo-cliff.json: adopts promo-cliff guard, funds EF floor first, and emits at least one ask", () => {
    const fixture = loadFixture("promo-cliff.json");
    const report = renderReport(fixture);

    expect(report).toContain("== Deferred-interest promo cliff + unfunded emergency fund ==");
    expect(report).toContain("Start month:    2027-01");
    expect(report).toContain("Monthly budget: $650.00 [user]");
    expect(report).toContain("Strategy:       avalanche (promo-guard priority: store until 2027-06)");
    expect(report).toContain("EF floor:       $1,000.00 [assumed] (savings start: $200.00 [statement])");

    // Unfunded EF floor ($800 needed) is funded in months 1-2 before extra debt payments wipe Store Promo in 2027-05.
    expect(report).toMatch(/2027-01.*\$525\.00\s+\$0\.00\s+\$725\.00/);
    expect(report).toMatch(/2027-02.*\$275\.00\s+\$0\.00\s+\$1,000\.00/);

    // Strategy comparison + promo-guard line and formula, plus back-interest total.
    expect(report).toContain("back interest $0.00");
    expect(report).toContain("Promo-cliff guard: adopted (store until 2027-06; interest $547.77 vs unguarded $912.84)");
    expect(report).toContain('formula: adopt "pay the deferred-promo debt first until its cliff"');

    // At least one ranked ask.
    expect(report).toContain("== Questions worth answering ==");
    expect(report).toContain("#1  Monthly expenses [input:monthlyExpenses] — impact $582.62 (reasons: payoffMonth, interest)");

    // Deterministic across calls, with no current timestamp.
    expect(renderReport(fixture)).toBe(report);
  });

  it("missing-apr.json: ranks the large Visa ask first and omits the tiny store card", () => {
    const fixture = loadFixture("missing-apr.json");
    const report = renderReport(fixture);

    expect(report).toContain("== Questions worth answering ==");
    expect(report).toContain("#1  Visa APR [debt:visa:apr] — impact $1,614.76 (reasons: payoffMonth, interest)");
    expect(report).toContain("What's the APR on Visa? We assumed 24.00% (could be 10.00%–36.00%)");
    expect(report).not.toContain("debt:store:apr");
    expect(report).not.toContain("#2");
  });

  it("plain-cards.json: shows non-zero avalanche/snowball delta, truncates at 24 rows by default, and --all shows all", () => {
    const fixture = loadFixture("plain-cards.json");
    const compact = renderReport(fixture);
    const full = renderReport(fixture, { all: true });

    expect(compact).toContain("Snowball vs avalanche delta (interestDeltaCents): $422.62");
    expect(compact).toContain("… 5 more months …");
    expect(compact).not.toContain("\n2029-05 ");
    expect(compact).toContain("Nothing assumed changes the answer");

    expect(full).not.toContain("more months");
    expect(full).toContain("\n2029-05 ");
  });

  it("--math prints a depth-limited Show-the-math tree for total interest", () => {
    const fixture = loadFixture("promo-cliff.json");
    const withMath = renderReport(fixture, { math: true });
    expect(withMath).toContain("== Show the math: Total interest ==");
    expect(withMath).toContain("= total interest + total deferred (back) interest");
    expect(withMath).toContain("Visa balance: $3,500.00 [statement] (from balance:01938a2b-0000-7000-8000-000000000101)");
    expect(withMath).toContain("depth limit");

    const shallow = renderReport(fixture, { math: true, mathMaxDepth: 1 });
    expect(shallow).toContain("Total interest: $547.77 [derived] — = Σ over 2 debts (2 inputs; depth limit)");
    expect(shallow).not.toContain("Visa balance: $3,500.00 [statement]");
  });

  it("marks back-interest postings, negative amortization, budget shortfall, and unreachable goals", () => {
    const fixture: DemoFixture = {
      name: "Edge flags check",
      input: {
        startMonth: "2027-01",
        maxMonths: 6,
        debts: [
          {
            id: "visa",
            name: "Visa",
            balance: stated(500000, [{ kind: "balance", id: "01938a2b-0000-7000-8000-000000000301" }], { label: "Visa balance" }),
            apr: stated(2400, [{ kind: "statement", id: "01938a2b-0000-7000-8000-000000000302" }], { label: "Visa APR" }),
            minPayment: { kind: "fixed", amountCents: 5000 }, // $50 < ~$101.92 monthly interest → NEG-AMORT
          },
          {
            id: "store",
            name: "Store",
            balance: stated(100000, [{ kind: "balance", id: "01938a2b-0000-7000-8000-000000000303" }], { label: "Store balance" }),
            apr: stated(2400, [{ kind: "statement", id: "01938a2b-0000-7000-8000-000000000304" }], { label: "Store APR" }),
            minPayment: { kind: "fixed", amountCents: 2500 },
            promo: { kind: "deferred", startMonth: "2027-01", endMonth: "2027-02" },
          },
        ],
      },
      plan: {
        // $60 < $75 total minimums → SHORTFALL, and Store cannot be paid off by 2027-02 → BACK-INTEREST
        monthlyBudget: userSet(6000, [{ kind: "override", id: "01938a2b-0000-7000-8000-000000000305" }], { label: "Monthly budget" }),
      },
      goals: {
        payoffBy: "2027-12", // beyond maxMonths: 6 → not reachable
      },
    };

    const report = renderReport(fixture);
    expect(report).toContain("SHORTFALL $15.00");
    expect(report).toContain("NEG-AMORT Visa");
    expect(report).toContain("BACK-INTEREST Store +");
    expect(report).toContain("payoffBy (2027-12): not reachable —");
  });

  it("rejects malformed fixtures with clear validation errors", () => {
    expect(() => validateFixture(null)).toThrow(/root must be a JSON object/);
    expect(() => validateFixture({ name: "", input: {}, plan: {} })).toThrow(/name must be a non-empty string/);
    expect(() =>
      validateFixture({
        name: "Bad resolved",
        input: {
          startMonth: "2027-01",
          debts: [{ id: "a", name: "A", balance: 1000, apr: { value: 1000, source: "statement" }, minPayment: { kind: "fixed", amountCents: 100 } }],
        },
        plan: { monthlyBudget: { value: 1000, source: "user" } },
      }),
    ).toThrow(/input\.debts\[0\]\.balance must be a JSON object/);
  });

  it("spawns the real CLI (tsx demo/cli.ts fixtures/promo-cliff.json) with exit 0 and fails non-zero on bad input", () => {
    const ok = spawnSync(TSX_BIN, ["demo/cli.ts", "fixtures/promo-cliff.json"], {
      cwd: ENGINE_ROOT,
      encoding: "utf8",
    });
    expect(ok.error).toBeUndefined();
    expect(ok.status).toBe(0);
    expect(ok.stderr).toBe("");
    expect(ok.stdout).toBe(`${renderReport(loadFixture("promo-cliff.json"))}\n`);

    const bad = spawnSync(TSX_BIN, ["demo/cli.ts", "fixtures/does-not-exist.json"], {
      cwd: ENGINE_ROOT,
      encoding: "utf8",
    });
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toMatch(/Fixture file not found/);
  });

  it("keeps src/ and demo/report.ts pure (no Node I/O or Date.now)", () => {
    const checkDir = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) files.push(...checkDir(full));
        else if (entry.name.endsWith(".ts")) files.push(full);
      }
      return files;
    };
    const pureFiles = [...checkDir(join(ENGINE_ROOT, "src")), join(ENGINE_ROOT, "demo", "report.ts")];
    for (const file of pureFiles) {
      const codeOnly = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      expect(codeOnly, file).not.toMatch(/from\s+["']node:|from\s+["'](fs|path|process|child_process)["']|Date\.now\s*\(/);
    }
  });
});
