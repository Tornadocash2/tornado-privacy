import { test } from 'node:test';
import assert from 'node:assert/strict';
import { typedData } from 'starknet';

globalThis.location = { origin: 'https://example.test' };
const { callSetMessage } = await import('../src/wallet.js');

test('wallet CallSet message matches the pool Cairo golden hash', () => {
  const message = callSetMessage([
    { contractAddress: '0x111', entrypoint: 'approve', calldata: ['0x1', '0x2'] },
  ], 'TEST');
  assert.equal(typedData.getMessageHash(message, '0x1234'),
    '0x79d05f5b8993f5a0a18c6f7001e4d573c3eb97f322f6008cc1420f4f611501f');
});
