import { nativeToScVal, scValToNative } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { bytesToHex } from '../src/index.ts';

describe('bytesToHex', () => {
  it('prints a hash read from a contract as hex, leading zeros included', () => {
    const read = scValToNative(nativeToScVal(new Uint8Array(32).fill(0x0a)));
    expect(bytesToHex(read)).toBe('0a'.repeat(32));
  });
});
