/** sha256Hex: synchronous on Node, Web Crypto in the browser; the two must agree byte for byte. */
import { describe, expect, it } from 'vitest';
import { digestPayload, sha256Hex } from '../../src/core/digest';

async function webCryptoHex(input: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('sha256Hex', () => {
  it('matches the SHA-256 test vector', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('gives the same digest as Web Crypto, including non-ASCII and lone surrogates', async () => {
    for (const s of ['abc', 'PAY-142 · décidé → 決定 🧾', '\ud800 lone', 'x'.repeat(100_000)])
      expect(await sha256Hex(s)).toBe(await webCryptoHex(s));
  });

  it('resolves in microtask order, so concurrent callers finish in call order', async () => {
    const order: number[] = [];
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        sha256Hex(`item ${i} ${'y'.repeat(i * 5000)}`).then(() => order.push(i)),
      ),
    );
    expect(order).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it('digestPayload is independent of key order', async () => {
    expect(await digestPayload({ a: 1, b: { c: 2, d: 3 } })).toBe(
      await digestPayload({ b: { d: 3, c: 2 }, a: 1 }),
    );
  });
});
