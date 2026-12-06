// Minimal ambient declarations for the platform-free runtime globals src/ relies on.
// Deliberately NOT lib "DOM"; src/ must typecheck on its own.
declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean });
  decode(input?: Uint8Array): string;
}

declare const crypto:
  | {
      getRandomValues(array: Uint8Array): Uint8Array;
    }
  | undefined;
