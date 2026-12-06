interface MinimalTextDecoder {
  decode(input?: Uint8Array): string;
}

declare const TextDecoder: {
  new (
    label?: string,
    options?: { fatal?: boolean; ignoreBOM?: boolean }
  ): MinimalTextDecoder;
};

/**
 * Decodes string or Uint8Array input into a JS string and strips any leading UTF-8 BOM.
 * Falls back to windows-1252 if raw bytes are not valid UTF-8 (common in legacy OFX 1.x files).
 */
export function decodeInput(input: string | Uint8Array): string {
  let text: string;
  if (typeof input === 'string') {
    text = input;
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(input);
    } catch {
      text = new TextDecoder('windows-1252').decode(input);
    }
  }
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}
