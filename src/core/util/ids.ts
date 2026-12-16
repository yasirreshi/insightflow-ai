/** Crockford-style alphabet without ambiguous characters (no I, L, O, U, 0, 1). */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

function randomChars(n: number): string {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/** Job identifiers appear in prompts and AI replies, so they are short and unambiguous. */
export function newJobId(): string {
  return `IF-${randomChars(6)}`;
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${randomChars(6).toLowerCase()}`;
}

export function newNonce(): string {
  return randomChars(8).toLowerCase();
}

export const JOB_ID_PATTERN = /IF-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}/;
