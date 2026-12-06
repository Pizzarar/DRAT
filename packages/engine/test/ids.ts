// Fixed UUIDv7-shaped ids for tests and fixtures (deterministic; no generator in src).
export const ID = {
  visaBalance: "01938a2b-0000-7000-8000-000000000001",
  visaApr: "01938a2b-0000-7000-8000-000000000002",
  mcBalance: "01938a2b-0000-7000-8000-000000000003",
  mcApr: "01938a2b-0000-7000-8000-000000000004",
  budget: "01938a2b-0000-7000-8000-000000000005",
  promo: "01938a2b-0000-7000-8000-000000000006",
  txn1: "01938a2b-0000-7000-8000-000000000101",
  txn2: "01938a2b-0000-7000-8000-000000000102",
  txn3: "01938a2b-0000-7000-8000-000000000103",
} as const;

/** UUIDv7-shaped id from an integer (tests only). */
export function uuid7(n: number): string {
  return `01938a2b-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;
}
