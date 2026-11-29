/** Cryptographically random identifiers (never Math.random for anything users can guess). */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export function randomId(len = 12): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  // 256 % 56 bias is negligible for non-secret ids; codes below use rejection sampling.
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/** 6-digit join code without modulo bias. Leading zeros allowed. */
export function joinCode(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / 1_000_000) * 1_000_000;
  let n: number;
  do {
    crypto.getRandomValues(buf);
    n = buf[0] ?? 0;
  } while (n >= limit);
  return String(n % 1_000_000).padStart(6, '0');
}

export function isJoinCode(s: string): boolean {
  return /^\d{6}$/.test(s);
}

/** "482913" -> "482 913" for readability on the big screen. */
export function formatCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** Extracts a 6-digit code from typed input like "482 913" or "#482-913". */
export function parseCode(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  return digits.length === 6 ? digits : null;
}
