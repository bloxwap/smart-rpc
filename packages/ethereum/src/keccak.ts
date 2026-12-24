/**
 * Minimal pure-TypeScript Keccak-256 (original 0x01 domain separator, as used by Ethereum)
 * and strict hex validation, avoiding a top-level `viem` runtime import on EVM cold start.
 * @module
 */

const MASK64 = 0xffffffffffffffffn;
const RATE = 136; // (1600 - 2 * 256) / 8

const RC: readonly bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const ROTC: readonly bigint[] = [
  1n, 3n, 6n, 10n, 15n, 21n, 28n, 36n, 45n, 55n, 2n, 14n,
  27n, 41n, 56n, 8n, 25n, 43n, 62n, 18n, 39n, 61n, 20n, 44n,
];

const PILN: readonly number[] = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
  15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

const HEX_DIGITS = "0123456789abcdef";

function rotl64(x: bigint, s: bigint): bigint {
  return ((x << s) | (x >> (64n - s))) & MASK64;
}

function keccakF1600(st: BigUint64Array): void {
  const bc = new BigUint64Array(5);
  for (let round = 0; round < 24; round += 1) {
    // Theta
    for (let i = 0; i < 5; i += 1) {
      bc[i] = st[i]! ^ st[i + 5]! ^ st[i + 10]! ^ st[i + 15]! ^ st[i + 20]!;
    }
    for (let i = 0; i < 5; i += 1) {
      const t = bc[(i + 4) % 5]! ^ rotl64(bc[(i + 1) % 5]!, 1n);
      for (let j = 0; j < 25; j += 5) st[j + i] = st[j + i]! ^ t;
    }
    // Rho and Pi
    let t = st[1]!;
    for (let i = 0; i < 24; i += 1) {
      const j = PILN[i]!;
      const next = st[j]!;
      st[j] = rotl64(t, ROTC[i]!);
      t = next;
    }
    // Chi
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i += 1) bc[i] = st[j + i]!;
      for (let i = 0; i < 5; i += 1) {
        st[j + i] = bc[i]! ^ ((~bc[(i + 1) % 5]! & MASK64) & bc[(i + 2) % 5]!);
      }
    }
    // Iota
    st[0] = st[0]! ^ RC[round]!;
  }
}

function hexNibble(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 97 && code <= 102) return code - 87;
  if (code >= 65 && code <= 70) return code - 55;
  return -1;
}

/** Matches viem `isHex(value, { strict: true })`: `0x` followed by zero or more ASCII hex digits. */
export function isStrictHex(value: string): boolean {
  if (typeof value !== "string" || value.length < 2 || value.charCodeAt(0) !== 48 || value.charCodeAt(1) !== 120) return false;
  for (let i = 2; i < value.length; i += 1) {
    if (hexNibble(value.charCodeAt(i)) < 0) return false;
  }
  return true;
}

/** Compute the `0x`-prefixed Ethereum Keccak-256 digest of a strict hex string (matching viem `keccak256`). */
export function keccak256Hex(hex: string): `0x${string}` {
  if (!isStrictHex(hex)) {
    throw new Error("keccak256Hex() requires a strict 0x-prefixed hex string.");
  }
  const digits = hex.length - 2;
  const byteLen = (digits + 1) >>> 1;
  const bytes = new Uint8Array(byteLen);
  let src = 2;
  let dst = 0;
  if ((digits & 1) === 1) {
    bytes[dst++] = hexNibble(hex.charCodeAt(src++));
  }
  while (src < hex.length) {
    bytes[dst++] = (hexNibble(hex.charCodeAt(src)) << 4) | hexNibble(hex.charCodeAt(src + 1));
    src += 2;
  }

  const st = new BigUint64Array(25);
  const block = new Uint8Array(RATE);
  let offset = 0;
  while (offset + RATE <= byteLen) {
    absorbBlock(st, bytes, offset);
    keccakF1600(st);
    offset += RATE;
  }
  const rem = byteLen - offset;
  block.set(bytes.subarray(offset), 0);
  block[rem] = 0x01;
  block[RATE - 1] = block[RATE - 1]! | 0x80;
  absorbBlock(st, block, 0);
  keccakF1600(st);

  let out = "0x";
  for (let lane = 0; lane < 4; lane += 1) {
    let v = st[lane]!;
    for (let b = 0; b < 8; b += 1) {
      const byte = Number(v & 0xffn);
      out += HEX_DIGITS[byte >>> 4]! + HEX_DIGITS[byte & 0x0f]!;
      v >>= 8n;
    }
  }
  return out as `0x${string}`;
}

function absorbBlock(st: BigUint64Array, src: Uint8Array, offset: number): void {
  for (let i = 0; i < 17; i += 1) {
    const base = offset + i * 8;
    const lo =
      (src[base]! |
        (src[base + 1]! << 8) |
        (src[base + 2]! << 16) |
        (src[base + 3]! << 24)) >>> 0;
    const hi =
      (src[base + 4]! |
        (src[base + 5]! << 8) |
        (src[base + 6]! << 16) |
        (src[base + 7]! << 24)) >>> 0;
    st[i] = st[i]! ^ (BigInt(lo) | (BigInt(hi) << 32n));
  }
}
