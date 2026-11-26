/**
 * Pure TypeScript implementation of Microsoft OneDrive's QuickXorHash (160-bit).
 * Zero Node.js dependencies; safe for Obsidian Mobile (iOS/Android) and Desktop.
 */

const WIDTH_IN_BITS = 160;
const WIDTH_IN_BYTES = WIDTH_IN_BITS / 8; // 20
const SHIFT = 11;

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Computes the Base64-encoded 20-byte QuickXorHash matching Microsoft Graph's `file.hashes.quickXorHash`.
 */
export function computeQuickXorHash(data: Uint8Array): string {
  // Fold input bytes modulo 160 since rotation by 160 bits is the identity
  const folded = new Uint8Array(WIDTH_IN_BITS);
  for (let i = 0; i < data.length; i++) {
    folded[i % WIDTH_IN_BITS] ^= data[i];
  }

  const rgb = new Uint8Array(WIDTH_IN_BYTES);
  for (let k = 0; k < WIDTH_IN_BITS; k++) {
    const val = folded[k];
    if (val === 0) continue;

    const shift = (k * SHIFT) % WIDTH_IN_BITS;
    const byteIdx = shift >> 3;
    const bitOff = shift & 7;

    rgb[byteIdx] ^= (val << bitOff) & 0xff;
    if (bitOff > 0) {
      rgb[(byteIdx + 1) % WIDTH_IN_BYTES] ^= val >> (8 - bitOff);
    }
  }

  // Fold 64-bit little-endian byte length into the last 8 bytes (rgb[12..19])
  const lenBytes = new Uint8Array(8);
  const view = new DataView(lenBytes.buffer);
  view.setBigUint64(0, BigInt(data.byteLength), true);
  for (let i = 0; i < 8; i++) {
    rgb[WIDTH_IN_BYTES - 8 + i] ^= lenBytes[i];
  }

  return uint8ToBase64(rgb);
}
