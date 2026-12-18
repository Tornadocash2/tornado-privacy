// Pinned single-pool STRK -> ETH route on Ekubo's Starknet Sepolia deployment.
// Sepolia liquidity sets a testnet exchange rate; it is not a market price.
export const EKUBO_EXECUTOR = '0x0db6ae52f7c8074f40a0647c2c5938a31682834055e9c63fa4b3de3044216c2';
export const EKUBO_EXECUTOR_CLASS = '0x202a0e4bd391f9f2191378807dbd7f7d8975384efc073072bde96d614a46605';
export const EKUBO_CORE = '0x0444a09d96389aa7148f1aada508e30b71299ffe650d9c97fdaae38cb9a23384';
export const EKUBO_ROUTER = '0x0045f933adf0607292468ad1c1dedaa74d5ad166392590e72676a34d01d7b763';
export const EKUBO_ROUTER_CLASS = '0x137a5970f752fd80649fb38d684b090decebec4f2853396617e4f2f01e5396a';
export const STRK = '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';
export const ETH = '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7';
export const POOL_FEE = '0xc49ba5e353f7d00000000000000000'; // 0.3% Ekubo swap fee
export const POOL_TICK_SPACING = '5982';
export const MAX_SWAP = 5n * 10n ** 18n;
const same = (a, b) => a != null && b != null && BigInt(a) === BigInt(b);
const bps = (amount, numerator) => BigInt(amount) * BigInt(numerator) / 10_000n;
export const outputFee = amount => (BigInt(amount) + 99n) / 100n;

export function inspectEkuboSwapActions(actions) {
  if (!Array.isArray(actions)) throw new Error('Invalid Ekubo swap actions');
  const allowed = new Set(['WriteOnce', 'Append', 'EmitNoteUsed', 'EmitOpenNoteCreated',
    'EmitEncNoteCreated', 'TransferTo', 'EmitWithdrawal', 'Invoke']);
  const byName = new Map();
  for (const action of actions) {
    const entries = Object.entries(action?.variant ?? {}).filter(([, value]) => value !== undefined);
    if (entries.length !== 1 || !allowed.has(entries[0][0])) throw new Error('Unexpected Ekubo swap action');
    const [name, value] = entries[0];
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(value);
  }
  const one = name => {
    const values = byName.get(name) ?? [];
    if (values.length !== 1) throw new Error(`Expected one ${name} action`);
    return values[0];
  };
  const used = one('EmitNoteUsed');
  const output = one('EmitOpenNoteCreated');
  const transfer = one('TransferTo');
  const withdrawal = one('EmitWithdrawal');
  const invoke = one('Invoke');
  const c = invoke.calldata;
  if ((byName.get('EmitEncNoteCreated') ?? []).length > 1 || !used.nullifier ||
      !same(output.token, ETH) || !same(transfer.token, STRK) ||
      !same(transfer.to_addr, EKUBO_EXECUTOR) || !same(withdrawal.token, STRK) ||
      !same(withdrawal.to_addr, EKUBO_EXECUTOR) || !same(withdrawal.amount, transfer.amount) ||
      !same(invoke.contract_address, EKUBO_EXECUTOR) || !Array.isArray(c) || c.length !== 13 ||
      !same(c[0], EKUBO_ROUTER) || !same(c[1], STRK) || !same(c[2], transfer.amount) ||
      !same(c[3], 0) || !same(c[4], STRK) || !same(c[5], ETH) ||
      !same(c[6], POOL_FEE) || !same(c[7], POOL_TICK_SPACING) || !same(c[8], 0) ||
      !same(c[11], 0) || !same(c[12], output.note_id) ||
      BigInt(transfer.amount) <= 0n || BigInt(transfer.amount) > MAX_SWAP) {
    throw new Error('Ekubo swap route does not match the pinned STRK to ETH pool');
  }
  const minimum = BigInt(c[9]) + (BigInt(c[10]) << 128n);
  if (minimum <= 0n || minimum >= 2n ** 128n) throw new Error('Invalid minimum ETH amount');
  return { amount: BigInt(transfer.amount), minimum, outputNoteId: output.note_id };
}

export async function quoteEkubo(rpc, account, amount, { selector } = {}) {
  const value = BigInt(amount);
  if (value <= 0n || value > MAX_SWAP) throw new Error('Swap must be greater than zero and at most 5 STRK');
  const key = [STRK, ETH, POOL_FEE, POOL_TICK_SPACING, '0'];
  const [price, liquidity, routerClass, executorClass] = await Promise.all([
    rpc.callContract({ contractAddress: EKUBO_CORE, entrypoint: 'get_pool_price', calldata: key }, 'latest'),
    rpc.callContract({ contractAddress: EKUBO_CORE, entrypoint: 'get_pool_liquidity', calldata: key }, 'latest'),
    rpc.getClassHashAt(EKUBO_ROUTER, 'latest'),
    rpc.getClassHashAt(EKUBO_EXECUTOR, 'latest'),
  ]);
  if (!same(routerClass, EKUBO_ROUTER_CLASS) || !same(executorClass, EKUBO_EXECUTOR_CLASS) ||
      BigInt(price[0]) === 0n || BigInt(liquidity[0]) === 0n) {
    throw new Error('Pinned Ekubo Sepolia route is unavailable');
  }
  const calls = [
    { contractAddress: STRK, entrypoint: 'transfer', calldata: [EKUBO_ROUTER, value, 0n] },
    { contractAddress: EKUBO_ROUTER, entrypoint: 'swap', calldata: [
      ...key, 0n, 0n, 0n, STRK, value, 0n] },
    { contractAddress: EKUBO_ROUTER, entrypoint: 'clear', calldata: [STRK] },
    { contractAddress: EKUBO_ROUTER, entrypoint: 'clear_minimum', calldata: [ETH, 1n, 0n] },
  ];
  const simulation = await account.simulateTransaction([{ type: 'INVOKE', payload: calls }],
    { skipValidate: true, tip: 0n });
  const trace = simulation.simulated_transactions?.[0]?.transaction_trace;
  if (!trace?.execute_invocation?.calls || trace.revert_reason) {
    throw new Error(`Ekubo quote failed: ${String(trace?.revert_reason ?? 'missing trace').slice(0, 180)}`);
  }
  const clear = trace.execute_invocation.calls.find(call => same(call.contract_address, EKUBO_ROUTER) &&
    same(call.entry_point_selector, selector));
  if (!clear || clear.result?.length !== 2) throw new Error('Ekubo quote did not return ETH output');
  const gross = BigInt(clear.result[0]) + (BigInt(clear.result[1]) << 128n);
  const minimum = bps(gross, 9800n);
  if (gross <= 0n || minimum <= 0n || gross >= 2n ** 128n) throw new Error('Ekubo quote has no usable ETH output');
  return { amount: value.toString(), expectedGross: gross.toString(), expectedFee: outputFee(gross).toString(),
    expectedNet: (gross - outputFee(gross)).toString(), minimumGross: minimum.toString(),
    minimumNet: (minimum - outputFee(minimum)).toString(), slippageBps: 200, poolFee: POOL_FEE,
    tickSpacing: POOL_TICK_SPACING, router: EKUBO_ROUTER, executor: EKUBO_EXECUTOR };
}
