// Sepolia-only fixed-quote STRK -> freely mintable TestBTC swap.
export const TEST_SWAP = '0x0411416a273dfcaa7f155877f52d4097d0aff2eb0c9f349f31841a5f8943a6ca';
export const TEST_SWAP_CLASS = '0x02ce2be0c6f9e6746759a10162ae1cadd42dcbc5e9ffffe1bffe638792bd20b2';
export const STRK = '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';
export const TEST_BTC = '0x046c8595568ad2919e1c1df2acefa5dfa283042906997943cccd4b22f0499470';
const same = (a, b) => a != null && b != null && BigInt(a) === BigInt(b);

export function inspectTestSwapActions(actions) {
  if (!Array.isArray(actions)) throw new Error('Invalid swap actions');
  const allowed = new Set(['WriteOnce', 'Append', 'EmitNoteUsed', 'EmitOpenNoteCreated',
    'EmitEncNoteCreated', 'TransferTo', 'EmitWithdrawal', 'Invoke']);
  const byName = new Map();
  for (const action of actions) {
    const entries = Object.entries(action?.variant ?? {}).filter(([, value]) => value !== undefined);
    if (entries.length !== 1 || !allowed.has(entries[0][0])) throw new Error('Unexpected action in test swap');
    const [name, value] = entries[0];
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(value);
  }
  const one = name => {
    const entries = byName.get(name) ?? [];
    if (entries.length !== 1) throw new Error(`Expected one ${name} action`);
    return entries[0];
  };
  const used = one('EmitNoteUsed');
  const output = one('EmitOpenNoteCreated');
  const transfer = one('TransferTo');
  const withdrawal = one('EmitWithdrawal');
  const invoke = one('Invoke');
  if ((byName.get('EmitEncNoteCreated') ?? []).length > 1 ||
      !same(output.token, TEST_BTC) || !same(transfer.token, STRK) ||
      !same(transfer.to_addr, TEST_SWAP) || !same(withdrawal.token, STRK) ||
      !same(withdrawal.to_addr, TEST_SWAP) || !same(withdrawal.amount, transfer.amount) ||
      !same(invoke.contract_address, TEST_SWAP) || !Array.isArray(invoke.calldata) ||
      invoke.calldata.length !== 2 || !same(invoke.calldata[0], transfer.amount) ||
      !same(invoke.calldata[1], output.note_id) ||
      BigInt(transfer.amount) <= 0n || BigInt(transfer.amount) > 5n * 10n ** 18n ||
      !used.nullifier) {
    throw new Error('Test swap route does not match STRK to TestBTC');
  }
  return { amount: BigInt(transfer.amount), outputNoteId: output.note_id };
}
