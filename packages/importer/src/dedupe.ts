// Dedupe, 3 layers (PLAN_IMPORT_M1 block C; rules adopted from @ingest's PLAN_INGEST):
//   (a) file sha256 per account: re-importing the same bytes is a no-op batch (see importer.ts).
//   (b) OFX/QFX row with FITID      → dedupeKey `fitid:<FITID>`.
//   (c) otherwise                   → dedupeKey `row:<sha256(account|date|cents|desc_norm|n)>`,
//       n = 0-based occurrence index of the (date, cents, desc_norm) tuple within this file
//       (counted over EVERY row, FITID rows included), so two real identical same-day charges
//       both land and overlapping exports don't double.
// Every row (FITID rows too) also gets that layer-(c) hash as `rowKey`, a secondary key: the
// importer uses it to catch OFX↔CSV overlaps and reissued FITIDs (see importer.ts).
// Uniqueness is (accountId, dedupeKey), enforced by the LedgerStore; rowKey is indexed, not unique.
// Platform-free: hashing uses WebCrypto (globalThis.crypto.subtle), available in Node ≥ 19,
// browsers and the Tauri webview.
import type { ParsedStatement, RawTxn } from './types.js';

declare const crypto: {
  subtle: { digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer> };
};
declare const TextEncoder: { new (): { encode(input: string): Uint8Array } };

const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

/** Lowercase hex SHA-256 of bytes (strings are UTF-8 encoded). */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let out = '';
  for (const b of digest) out += HEX[b]!;
  return out;
}

/** Layer (a): file identity. */
export function fileSha256(fileBytes: string | Uint8Array): Promise<string> {
  return sha256Hex(fileBytes);
}

/**
 * desc_norm: uppercase, strip `#1234` refs and long digit runs (≥ 4 digits: store numbers,
 * card/ref numbers), collapse whitespace, trim.
 */
export function normalizeDescription(desc: string): string {
  return desc
    .toUpperCase()
    .replace(/#\s*\d+/g, ' ')
    .replace(/\d{4,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface DedupeKey {
  /** Primary key: `fitid:<FITID>` (layer b) or `row:<hash>` (layer c). */
  dedupeKey: string;
  /** Secondary key: layer-(c) `row:<hash>` for every row. Equals dedupeKey when layer is 'row'. */
  rowKey: string;
  descNorm: string;
  layer: 'fitid' | 'row';
}

function fitidOf(t: RawTxn): string | null {
  const f = t.fitid?.trim();
  return f === undefined || f === '' ? null : f;
}

/**
 * Layers (b)+(c): one key pair per txn, aligned with `statement.txns`.
 * `accountKey` must be stable across stores/runs (use LedgerAccount.externalKey, not the minted id).
 */
export async function computeDedupeKeys(
  statement: Pick<ParsedStatement, 'txns'>,
  accountKey: string
): Promise<DedupeKey[]> {
  const occurrences = new Map<string, number>();
  const out: DedupeKey[] = [];
  for (const t of statement.txns) {
    const descNorm = normalizeDescription(t.payee);
    const tuple = `${t.date}|${t.amountCents}|${descNorm}`;
    const n = occurrences.get(tuple) ?? 0;
    occurrences.set(tuple, n + 1);
    const rowKey = `row:${await sha256Hex(`${accountKey}|${tuple}|${n}`)}`;
    const fitid = fitidOf(t);
    if (fitid !== null) out.push({ dedupeKey: `fitid:${fitid}`, rowKey, descNorm, layer: 'fitid' });
    else out.push({ dedupeKey: rowKey, rowKey, descNorm, layer: 'row' });
  }
  return out;
}
