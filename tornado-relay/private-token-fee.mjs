export const FEE_BPS = 100n;
export const BPS_DENOMINATOR = 10_000n;
export const FEE_COLLECTOR = '0x02573edd33680630312fb21d7f977f1d9433e6a2d26fa8414edb784a5f91a360';
export const TOKENS = Object.freeze([
  { symbol: 'STRK', address: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', decimals: 18 },
  { symbol: 'ETH', address: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7', decimals: 18 },
  { symbol: 'TestBTC', address: '0x046c8595568ad2919e1c1df2acefa5dfa283042906997943cccd4b22f0499470', decimals: 18 },
]);
const same = (a, b) => a != null && b != null && BigInt(a) === BigInt(b);

export function feeFor(gross) {
  const value = BigInt(gross);
  if (value <= 0n || value > (2n ** 128n - 1n)) throw new Error('Invalid deposit amount');
  const fee = (value * FEE_BPS + BPS_DENOMINATOR - 1n) / BPS_DENOMINATOR;
  if (fee >= value) throw new Error('Deposit is too small after the fee');
  return fee;
}

export function inspectDepositActions(actions, depositor) {
  if (!Array.isArray(actions)) throw new Error('Invalid server actions');
  const allowed = new Set(['TransferFrom', 'EmitDeposit', 'WriteOnce', 'Append',
    'EmitViewingKeySet', 'EmitEncNoteCreated', 'TransferTo', 'EmitWithdrawal']);
  const byName = new Map();
  for (const action of actions) {
    const entries = Object.entries(action?.variant ?? {}).filter(([, value]) => value !== undefined);
    if (entries.length !== 1 || !allowed.has(entries[0][0])) throw new Error('Unexpected action in deposit proof');
    const [name, value] = entries[0];
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(value);
  }
  const one = name => {
    const entries = byName.get(name) ?? [];
    if (entries.length !== 1) throw new Error(`Expected one ${name} action`);
    return entries[0];
  };
  const from = one('TransferFrom');
  const deposited = one('EmitDeposit');
  const to = one('TransferTo');
  const withdrawn = one('EmitWithdrawal');
  one('EmitEncNoteCreated');
  if (!same(from.from_addr, depositor) || !same(deposited.user_addr, depositor) ||
      !same(from.token, deposited.token) || !same(from.amount, deposited.amount) ||
      !same(to.token, from.token) || !same(withdrawn.token, from.token) ||
      !same(to.to_addr, FEE_COLLECTOR) || !same(withdrawn.to_addr, FEE_COLLECTOR) ||
      !same(to.amount, withdrawn.amount)) {
    throw new Error('Deposit and private fee actions do not match');
  }
  const token = TOKENS.find(item => same(item.address, from.token));
  if (!token) throw new Error('Deposit token is not enabled for fee sponsorship');
  const gross = BigInt(from.amount);
  const fee = feeFor(gross);
  if (!same(to.amount, fee)) throw new Error('Private fee is not exactly 1% of deposit');
  return { token, gross, fee, net: gross - fee };
}

export function rejectUnpaidDepositActions(actions) {
  if (!Array.isArray(actions)) throw new Error('Invalid server actions');
  const inbound = new Set(['TransferFrom', 'EmitDeposit', 'EmitOpenNoteCreated',
    'Invoke', 'InvokeWithComputation']);
  for (const action of actions) {
    if (Object.entries(action?.variant ?? {}).some(([name, value]) => value !== undefined && inbound.has(name))) {
      throw new Error('Deposits must use the private token fee route');
    }
  }
}

// Account contracts decide whether their signatures are valid. Braavos and
// other smart wallets can use more than two felts, so keep the array intact.
export function validateSignedApproval(signed, { relayer, pool, token, gross, selector, now }) {
  const execution = signed?.outsideExecution;
  const approval = execution?.calls?.[0];
  const numeric = value => typeof value === 'string' &&
    /^(?:0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(value) && BigInt(value) < 2n ** 252n;
  if (!numeric(signed?.signerAddress) || signed?.version !== '2' ||
      !same(execution?.caller, relayer) || !numeric(execution?.nonce) ||
      !Number.isSafeInteger(execution?.execute_after) || !Number.isSafeInteger(execution?.execute_before) ||
      execution.execute_after > now || execution.execute_before <= now || execution.execute_before > now + 900 ||
      !Array.isArray(execution.calls) || execution.calls.length !== 1 ||
      !same(approval?.to, token) || !same(approval?.selector, selector) ||
      !Array.isArray(approval?.calldata) || approval.calldata.length !== 3 ||
      !same(approval.calldata[0], pool) || !same(approval.calldata[1], gross) ||
      !same(approval.calldata[2], 0)) {
    throw new Error('Signed approval does not match the fee-paying deposit');
  }
  if (!Array.isArray(signed.signature) || signed.signature.length < 1 ||
      signed.signature.length > 64 || !signed.signature.every(numeric)) {
    throw new Error('Wallet approval signature is malformed');
  }
  return execution;
}
