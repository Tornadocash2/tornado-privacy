import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { FEE_COLLECTOR, TOKENS, feeFor, inspectDepositActions, rejectUnpaidDepositActions } from './private-token-fee.mjs';

const depositor = '0x123';
const token = TOKENS[2].address;
const actions = (gross, fee, overrides = {}) => [
  { variant: { TransferFrom: { from_addr: depositor, token, amount: String(gross) } } },
  { variant: { EmitDeposit: { user_addr: depositor, token, amount: String(gross) } } },
  { variant: { WriteOnce: { storage_address: '1', value: ['2'] } } },
  { variant: { EmitEncNoteCreated: { note_id: '3', packed_value: '4' } } },
  { variant: { TransferTo: { to_addr: overrides.to ?? FEE_COLLECTOR,
    token: overrides.token ?? token, amount: String(fee) } } },
  { variant: { EmitWithdrawal: { to_addr: overrides.to ?? FEE_COLLECTOR,
    token: overrides.token ?? token, amount: String(fee) } } },
];

test('rounds the 1% fee up in token base units and leaves a positive note', () => {
  assert.equal(feeFor(10n ** 18n), 10n ** 16n);
  assert.equal(feeFor(101n), 2n);
  assert.throws(() => feeFor(1n), /too small/);
  assert.throws(() => feeFor(0n), /Invalid/);
});

test('accepts a single deposit with matching private fee withdrawal', () => {
  const decoded = actions(10n ** 18n, 10n ** 16n).map(action => ({ variant: {
    WriteOnce: undefined, TransferFrom: undefined, EmitDeposit: undefined,
    TransferTo: undefined, EmitWithdrawal: undefined, EmitEncNoteCreated: undefined,
    ...action.variant,
  } }));
  const result = inspectDepositActions(decoded, depositor);
  assert.equal(result.token.symbol, 'TestBTC');
  assert.equal(result.net, 99n * 10n ** 16n);
});

test('rejects missing, diverted, or duplicated fees and unrelated actions', () => {
  assert.throws(() => inspectDepositActions(actions(1000, 9), depositor), /exactly 1%/);
  assert.throws(() => inspectDepositActions(actions(1000, 10, { to: '0x456' }), depositor), /do not match/);
  assert.throws(() => inspectDepositActions(actions(1000, 10, { token: TOKENS[0].address }), depositor), /do not match/);
  assert.throws(() => inspectDepositActions([...actions(1000, 10), ...actions(1000, 10)], depositor), /Expected one/);
  assert.throws(() => inspectDepositActions([...actions(1000, 10), { variant: { Invoke: {} } }], depositor), /Unexpected action/);
});

test('generic relay accepts withdrawals but rejects every inbound action', () => {
  rejectUnpaidDepositActions([
    { variant: { WriteOnce: {} } },
    { variant: { TransferTo: {} } },
    { variant: { EmitWithdrawal: {} } },
    { variant: { EmitEncNoteCreated: {} } },
  ]);
  for (const name of ['TransferFrom', 'EmitDeposit', 'EmitOpenNoteCreated', 'Invoke', 'InvokeWithComputation']) {
    assert.throws(() => rejectUnpaidDepositActions([{ variant: { [name]: {} } }]), /private token fee route/);
  }
});
