declare const crypto:
  | {
      getRandomValues(array: Uint8Array): Uint8Array;
    }
  | undefined;

export interface UuidV7Options {
  /** Returns current Unix epoch time in milliseconds (defaults to Date.now) */
  now?: () => number;
  /** Fills the provided buffer with cryptographically random bytes (defaults to crypto.getRandomValues) */
  randomBytes?: (buf: Uint8Array) => void;
}

const HEX_TABLE: string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0')
);

function defaultRandomBytes(buf: Uint8Array): void {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Global crypto.getRandomValues is unavailable in this runtime');
  }
  crypto.getRandomValues(buf);
}

function formatUuidBytes(b: Uint8Array): string {
  return (
    HEX_TABLE[b[0]!]! +
    HEX_TABLE[b[1]!]! +
    HEX_TABLE[b[2]!]! +
    HEX_TABLE[b[3]!]! +
    '-' +
    HEX_TABLE[b[4]!]! +
    HEX_TABLE[b[5]!]! +
    '-' +
    HEX_TABLE[b[6]!]! +
    HEX_TABLE[b[7]!]! +
    '-' +
    HEX_TABLE[b[8]!]! +
    HEX_TABLE[b[9]!]! +
    '-' +
    HEX_TABLE[b[10]!]! +
    HEX_TABLE[b[11]!]! +
    HEX_TABLE[b[12]!]! +
    HEX_TABLE[b[13]!]! +
    HEX_TABLE[b[14]!]! +
    HEX_TABLE[b[15]!]!
  );
}

/**
 * Creates a stateful RFC 9562 UUIDv7 generator with monotonic sub-millisecond ordering
 * and optional injectable clock/RNG for deterministic testing.
 */
export function createUuidV7Generator(
  defaults: UuidV7Options = {}
): (overrides?: UuidV7Options) => string {
  let lastMs = -1;
  let seq = 0;

  return (overrides?: UuidV7Options): string => {
    const nowFn = overrides?.now ?? defaults.now ?? Date.now;
    const rngFn = overrides?.randomBytes ?? defaults.randomBytes ?? defaultRandomBytes;

    const rawBytes = new Uint8Array(16);
    rngFn(rawBytes);

    let ms = Math.floor(nowFn());
    if (!Number.isFinite(ms) || ms < 0) {
      throw new Error(`Invalid timestamp for UUIDv7: ${ms}`);
    }

    if (ms > lastMs) {
      lastMs = ms;
      // Seed 12-bit monotonic sequence counter from random bytes (leave headroom by masking 11 bits)
      seq = ((rawBytes[6]! & 0x07) << 8) | rawBytes[7]!;
    } else {
      ms = lastMs;
      seq += 1;
      if (seq > 0x0fff) {
        // 12-bit counter overflow within a single ms: advance logical ms
        lastMs += 1;
        ms = lastMs;
        seq = 0;
      }
    }

    const ts = BigInt(ms);
    rawBytes[0] = Number((ts >> 40n) & 0xffn);
    rawBytes[1] = Number((ts >> 32n) & 0xffn);
    rawBytes[2] = Number((ts >> 24n) & 0xffn);
    rawBytes[3] = Number((ts >> 16n) & 0xffn);
    rawBytes[4] = Number((ts >> 8n) & 0xffn);
    rawBytes[5] = Number(ts & 0xffn);

    // Version 7 (0b0111) in high nibble of byte 6 + 12-bit monotonic rand_a in low nibble of byte 6 & byte 7
    rawBytes[6] = 0x70 | ((seq >> 8) & 0x0f);
    rawBytes[7] = seq & 0xff;

    // RFC 9562 variant (0b10) in top 2 bits of byte 8
    rawBytes[8] = (rawBytes[8]! & 0x3f) | 0x80;

    return formatUuidBytes(rawBytes);
  };
}

const defaultGenerator = createUuidV7Generator();

/**
 * Generates an RFC 9562 UUIDv7 string (`xxxxxxxx-xxxx-7xxx-[89ab]xxx-xxxxxxxxxxxx`).
 * When called without options, shares monotonic state across same-millisecond calls;
 * when called with injectable `{ now, randomBytes }`, formats directly from the provided inputs.
 */
export function uuidv7(options?: UuidV7Options): string {
  if (options?.now !== undefined || options?.randomBytes !== undefined) {
    const nowFn = options.now ?? Date.now;
    const rngFn = options.randomBytes ?? defaultRandomBytes;
    const rawBytes = new Uint8Array(16);
    rngFn(rawBytes);

    const ms = Math.floor(nowFn());
    if (!Number.isFinite(ms) || ms < 0) {
      throw new Error(`Invalid timestamp for UUIDv7: ${ms}`);
    }

    const ts = BigInt(ms);
    rawBytes[0] = Number((ts >> 40n) & 0xffn);
    rawBytes[1] = Number((ts >> 32n) & 0xffn);
    rawBytes[2] = Number((ts >> 24n) & 0xffn);
    rawBytes[3] = Number((ts >> 16n) & 0xffn);
    rawBytes[4] = Number((ts >> 8n) & 0xffn);
    rawBytes[5] = Number(ts & 0xffn);

    rawBytes[6] = (rawBytes[6]! & 0x0f) | 0x70;
    rawBytes[8] = (rawBytes[8]! & 0x3f) | 0x80;

    return formatUuidBytes(rawBytes);
  }
  return defaultGenerator();
}
