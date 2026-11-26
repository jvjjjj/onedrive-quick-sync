import { describe, expect, it } from "vitest";
import { computeQuickXorHash } from "../src/utils/quickXorHash";

/**
 * Direct bit-level BigInt reference implementation of Microsoft QuickXorHash
 * (rotates each byte b[i] left by (i * 11) % 160 in a 160-bit little-endian register,
 * then XORs 64-bit little-endian length into bytes 12..19).
 */
function referenceQuickXorHash(data: Uint8Array): string {
  const mask160 = (1n << 160n) - 1n;
  let state = 0n;
  for (let i = 0; i < data.length; i++) {
    const shift = BigInt((i * 11) % 160);
    const val = BigInt(data[i]);
    const rotated =
      ((val << shift) | (val >> (160n - shift))) & mask160;
    state ^= rotated;
  }

  const out = new Uint8Array(20);
  for (let i = 0; i < 20; i++) {
    out[i] = Number((state >> BigInt(i * 8)) & 0xffn);
  }

  const lenBuf = new Uint8Array(8);
  new DataView(lenBuf.buffer).setBigUint64(0, BigInt(data.length), true);
  for (let i = 0; i < 8; i++) {
    out[12 + i] ^= lenBuf[i];
  }

  return Buffer.from(out).toString("base64");
}

describe("computeQuickXorHash", () => {
  it("computes empty buffer as 20 zero bytes", () => {
    const hash = computeQuickXorHash(new Uint8Array(0));
    expect(hash).toBe("AAAAAAAAAAAAAAAAAAAAAAAAAAA=");
    expect(hash).toBe(referenceQuickXorHash(new Uint8Array(0)));
  });

  it("matches bit-level reference for short ASCII strings", () => {
    const enc = new TextEncoder();
    for (const sample of ["a", "abc", "hello world", "Obsidian + OneDrive"]) {
      const bytes = enc.encode(sample);
      expect(computeQuickXorHash(bytes)).toBe(referenceQuickXorHash(bytes));
    }
  });

  it("matches bit-level reference for UTF-8 Chinese text", () => {
    const bytes = new TextEncoder().encode("手机端 Obsidian 双向同步笔记测试 📝");
    expect(computeQuickXorHash(bytes)).toBe(referenceQuickXorHash(bytes));
  });

  it("handles 160-byte, 161-byte, and multi-block wrap-around boundaries", () => {
    for (const len of [159, 160, 161, 320, 1000, 4096]) {
      const buf = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        buf[i] = (i * 37 + 13) & 0xff;
      }
      expect(computeQuickXorHash(buf)).toBe(referenceQuickXorHash(buf));
    }
  });
});
