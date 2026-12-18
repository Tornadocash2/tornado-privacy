import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectEkuboSwapActions, outputFee, STRK, ETH, EKUBO_EXECUTOR,
  EKUBO_ROUTER, POOL_FEE, POOL_TICK_SPACING } from './private-ekubo-swap.mjs';

const amount = 10n ** 18n;
const minimum = 730900080975462n;
const action = (name, value) => ({ variant: { [name]: value } });
const route = () => [
  action('WriteOnce', { storage_address: '1', value: ['2'] }),
  action('EmitNoteUsed', { nullifier: '3' }),
  action('EmitOpenNoteCreated', { token: ETH, note_id: '4' }),
  action('TransferTo', { token: STRK, to_addr: EKUBO_EXECUTOR, amount }),
  action('EmitWithdrawal', { token: STRK, to_addr: EKUBO_EXECUTOR, amount }),
  action('Invoke', { contract_address: EKUBO_EXECUTOR, calldata: [
    EKUBO_ROUTER, STRK, amount, 0n, STRK, ETH, POOL_FEE,
    POOL_TICK_SPACING, 0n, minimum, 0n, 0n, '4',
  ] }),
];

test('accepts the pinned private STRK to ETH route with minimum output', () => {
  assert.deepEqual(inspectEkuboSwapActions(route()), { amount, minimum, outputNoteId: '4' });
  assert.equal(outputFee(757552685501n), 7575526856n);
});

test('rejects deposits, route changes, and missing slippage protection', () => {
  for (const extra of [
    action('TransferFrom', { token: STRK, amount }),
    action('EmitDeposit', { token: STRK, amount }),
    action('Invoke', { contract_address: EKUBO_EXECUTOR, calldata: [] }),
  ]) assert.throws(() => inspectEkuboSwapActions([...route(), extra]));
  for (const [index, key, value] of [
    [2, 'token', STRK], [3, 'to_addr', '0x1'], [4, 'amount', amount + 1n],
  ]) {
    const changed = route();
    const name = Object.keys(changed[index].variant)[0];
    changed[index].variant[name][key] = value;
    assert.throws(() => inspectEkuboSwapActions(changed));
  }
  for (const [index, value] of [
    [0, '0x1'], [5, STRK], [6, '0'], [9, 0n], [12, '5'],
  ]) {
    const changed = route();
    changed[5].variant.Invoke.calldata[index] = value;
    assert.throws(() => inspectEkuboSwapActions(changed));
  }
});
