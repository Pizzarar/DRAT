import type {
  ParseStatementOptions,
  ParseStatementResult,
} from '../types.js';
import { parseCsv } from './csv.js';
import { decodeInput } from './decode.js';
import { parseOfx } from './ofx.js';

function detectFormatFromNameOrContent(
  fileName: string,
  input: string | Uint8Array
): 'ofx' | 'qfx' | 'csv' {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.qfx')) return 'qfx';
  if (lower.endsWith('.ofx')) return 'ofx';
  if (lower.endsWith('.csv')) return 'csv';

  const preview = decodeInput(
    typeof input === 'string' ? input.slice(0, 2048) : input.subarray(0, 2048)
  ).trimStart();
  if (
    /^OFXHEADER\s*:/i.test(preview) ||
    /^<\?OFX/i.test(preview) ||
    /<OFX(?:\s|>)/i.test(preview)
  ) {
    return 'ofx';
  }
  return 'csv';
}

/**
 * Unified statement entry point for OFX 1.x/2.x, QFX, and CSV files.
 */
export function parseStatement(
  input: string | Uint8Array,
  options: ParseStatementOptions
): ParseStatementResult {
  const format = detectFormatFromNameOrContent(options.fileName, input);

  if (format === 'ofx' || format === 'qfx') {
    const ofxOpts: { format: 'ofx' | 'qfx'; accountId?: string } = { format };
    if (options.accountId !== undefined) {
      ofxOpts.accountId = options.accountId;
    }
    const statement = parseOfx(input, ofxOpts);
    return { kind: 'parsed', statement };
  }

  const csvOpts: { accountId?: string; profiles?: readonly import('../types.js').CsvProfile[] } = {};
  if (options.accountId !== undefined) {
    csvOpts.accountId = options.accountId;
  }
  if (options.profiles !== undefined) {
    csvOpts.profiles = options.profiles;
  }
  return parseCsv(input, csvOpts);
}

export { parseOfx, parseOfxDate } from './ofx.js';
export type { ParseOfxOptions } from './ofx.js';
export { parseCsv, parseCsvRows } from './csv.js';
export type { ParseCsvOptions } from './csv.js';
export {
  BUILTIN_CSV_PROFILES,
  buildMappingProposal,
  computeCanonicalBuiltinSignature,
  computeHeaderSignature,
  confirmProposal,
  matchCsvProfile,
  normalizeHeaderCell,
  parseCsvDate,
} from './profiles.js';
export { parseAmountToCents } from './money.js';
