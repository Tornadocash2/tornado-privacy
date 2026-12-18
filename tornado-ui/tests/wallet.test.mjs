import { test } from 'node:test';
import assert from 'node:assert/strict';
import { typedData } from 'starknet';

globalThis.location = { origin: 'https://example.test' };
const { callSetMessage, refreshWalletChoices } = await import('../src/wallet.js');

test('wallet CallSet message matches the pool Cairo golden hash', () => {
  const message = callSetMessage([
    { contractAddress: '0x111', entrypoint: 'approve', calldata: ['0x1', '0x2'] },
  ], 'TEST');
  assert.equal(typedData.getMessageHash(message, '0x1234'),
    '0x79d05f5b8993f5a0a18c6f7001e4d573c3eb97f322f6008cc1420f4f611501f');
});

test('wallet list refreshes when Braavos injects after the page loads', () => {
  const previousWindow = globalThis.window;
  const previousOption = globalThis.Option;
  globalThis.window = {};
  globalThis.Option = class { constructor(name, value) { this.textContent = name; this.value = value; } };
  const select = { value: '', options: [], updates: 0,
    replaceChildren(...options) { this.options = options; this.value = options[0]?.value ?? ''; this.updates++; } };
  try {
    assert.equal(refreshWalletChoices(select).length, 0);
    assert.equal(select.options[0].textContent, 'Looking for a Starknet wallet…');
    globalThis.window.starknet_braavos = { name: 'Braavos', request: async () => null };
    assert.equal(refreshWalletChoices(select).length, 1);
    assert.equal(select.value, 'starknet_braavos');
    assert.equal(select.options[1].textContent, 'Braavos');
    const updates = select.updates;
    refreshWalletChoices(select);
    assert.equal(select.updates, updates);
  } finally {
    globalThis.window = previousWindow;
    globalThis.Option = previousOption;
  }
});
