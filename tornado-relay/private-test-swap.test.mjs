import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectTestSwapActions, STRK, TEST_BTC, TEST_SWAP } from './private-test-swap.mjs';

const amount = 100000000000000000n;
const action = (name, value) => ({ variant: { [name]: value } });
const route = () => [
  action('WriteOnce', { storage_address: '1', value: ['2'] }),
  action('EmitNoteUsed', { nullifier: '3' }),
  action('EmitOpenNoteCreated', { token: TEST_BTC, note_id: '4' }),
  action('TransferTo', { token: STRK, to_addr: TEST_SWAP, amount }),
  action('EmitWithdrawal', { token: STRK, to_addr: TEST_SWAP, amount }),
  action('Invoke', { contract_address: TEST_SWAP, calldata: [amount, '4'] }),
];

test('accepts only the matching private STRK to TestBTC route', () => {
  assert.equal(inspectTestSwapActions(route()).amount, amount);
  for (const extra of [
    action('TransferFrom', { token: STRK, amount }),
    action('EmitDeposit', { token: STRK, amount }),
    action('Invoke', { contract_address: TEST_SWAP, calldata: [amount, '4'] }),
    action('TransferTo', { token: STRK, to_addr: '0x1', amount: 1n }),
  ]) assert.throws(() => inspectTestSwapActions([...route(), extra]));
  const wrongTarget = route();
  wrongTarget[4] = action('EmitWithdrawal', { token: STRK, to_addr: '0x1', amount });
  assert.throws(() => inspectTestSwapActions(wrongTarget));
  const wrongNote = route();
  wrongNote[5] = action('Invoke', { contract_address: TEST_SWAP, calldata: [amount, '5'] });
  assert.throws(() => inspectTestSwapActions(wrongNote));
});
