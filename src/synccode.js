// Sync codes (TODO.md decision 6): 120 random bits written as 24 Crockford base32 characters and
// shown in groups of 4, e.g. 7K3M-9QXR-2DWT-HB4N-0PZC-5FGA. Used by both the browser and the
// server, so it only relies on the Web Crypto API that both have.

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I, L, O or U
const VALID = /^[0-9A-HJKMNP-TV-Z]{24}$/;

/** A new random code, normalized (no dashes). */
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(15)); // 15 bytes = 120 bits = 24 × 5
  let out = '';
  let value = 0;
  let bits = 0;
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xfff; // never more than 12 unread bits
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(value >> bits) & 31];
    }
  }
  return out;
}

/**
 * The normalized code for something a person typed or pasted, or null if it isn't one. Case,
 * spaces and dashes don't matter, and O, I and L are read as 0, 1 and 1.
 */
export function normalizeCode(input) {
  if (typeof input !== 'string' || input.length > 100) return null;
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return VALID.test(s) ? s : null;
}

/** A normalized code in groups of 4, for showing to people. */
export function formatCode(code) {
  return code.match(/.{1,4}/g).join('-');
}
