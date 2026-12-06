import { describe, expect, it } from 'vitest';
import { needsRewrap, open, seal, tokenContext, VaultError } from '../src/vault';

const key = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');

describe('vault', () => {
  const keys = { MASTER_KEY: key() };
  const ctx = tokenContext('org_a', 'acc_1');

  it('round-trips and never contains the plaintext', async () => {
    const { envelope } = await seal(keys, 'secret-msp-token-1234567890', ctx);
    expect(envelope.startsWith('v1.')).toBe(true);
    expect(envelope).not.toContain('secret-msp-token');
    expect(await open(keys, envelope, ctx)).toBe('secret-msp-token-1234567890');
  });

  it('gives a different envelope every time (fresh KEM encapsulation)', async () => {
    const a = await seal(keys, 'x'.repeat(20), ctx);
    const b = await seal(keys, 'x'.repeat(20), ctx);
    expect(a.envelope).not.toBe(b.envelope);
    expect(a.keyId).toBe(b.keyId);
  });

  it('refuses another row or tenant (context binding)', async () => {
    const { envelope } = await seal(keys, 'token-for-org-a-only', ctx);
    await expect(open(keys, envelope, tokenContext('org_b', 'acc_1'))).rejects.toBeInstanceOf(VaultError);
    await expect(open(keys, envelope, tokenContext('org_a', 'acc_2'))).rejects.toBeInstanceOf(VaultError);
  });

  it('refuses tampering with any part', async () => {
    const { envelope } = await seal(keys, 'token-tamper-check-123', ctx);
    const parts = envelope.split('.');
    for (const i of [2, 3, 4]) {
      const p = [...parts];
      p[i] = (p[i][0] === 'A' ? 'B' : 'A') + p[i].slice(1);
      await expect(open(keys, p.join('.'), ctx)).rejects.toBeInstanceOf(VaultError);
    }
  });

  it('refuses a different master key', async () => {
    const { envelope } = await seal(keys, 'token-other-master-123', ctx);
    await expect(open({ MASTER_KEY: key() }, envelope, ctx)).rejects.toThrow(/master key/);
  });

  it('opens with MASTER_KEY_PREVIOUS during rotation and flags rewrap', async () => {
    const { envelope } = await seal(keys, 'token-rotation-12345678', ctx);
    const rotated = { MASTER_KEY: key(), MASTER_KEY_PREVIOUS: keys.MASTER_KEY };
    expect(await open(rotated, envelope, ctx)).toBe('token-rotation-12345678');
    expect(await needsRewrap(rotated, envelope)).toBe(true);
    expect(await needsRewrap(keys, envelope)).toBe(false);
  });

  it('rejects a master key that is not 32 bytes', async () => {
    await expect(seal({ MASTER_KEY: 'c2hvcnQ=' }, 'x', ctx)).rejects.toThrow(/32 bytes/);
  });
});
