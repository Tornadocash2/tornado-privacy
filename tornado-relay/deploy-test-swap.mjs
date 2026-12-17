// Sepolia-only STRK -> TestBTC fixed-quote swap. TestBTC is freely mintable and
// has no BTC value. Run on the test VPS with its funded relay account.
import { readFileSync, writeFileSync } from 'node:fs';
import { Account, RpcProvider, constants } from 'starknet';

const POOL = '0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095';
const STRK = '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';
const BTC = '0x046c8595568ad2919e1c1df2acefa5dfa283042906997943cccd4b22f0499470';
const SWAP_CLASS = '0x02ce2be0c6f9e6746759a10162ae1cadd42dcbc5e9ffffe1bffe638792bd20b2';
const BTC_CLASS = '0x04b98f7b01b90b60a16197a48be451aba6a280e3edbcf907c05c6691f5a8d819';
const LIQUIDITY = 5n * 10n ** 18n;
const accountConfig = JSON.parse(readFileSync(process.env.TORNADO_RELAY_ACCOUNT ?? '/home/ubuntu/tornado-relay/account.json', 'utf8'));
const rpc = new RpcProvider({ nodeUrl: process.env.SEPOLIA_POOL_RPC ?? 'https://139.99.46.107.sslip.io/rpc' });
const account = new Account({ provider: rpc, address: accountConfig.address, signer: accountConfig.privateKey, cairoVersion: '1' });
const same = (a, b) => BigInt(a) === BigInt(b);
const balance = async (token, holder) => {
  const [low, high] = await rpc.callContract({ contractAddress: token, entrypoint: 'balance_of', calldata: [holder] }, 'latest');
  return BigInt(low) + (BigInt(high) << 128n);
};
const accepted = async hash => {
  const receipt = await rpc.waitForTransaction(hash, { retryInterval: 4000, successStates: ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'] });
  if (!receipt.isSuccess()) throw new Error(`Transaction failed: ${hash}`);
};

if (await rpc.getChainId() !== constants.StarknetChainId.SN_SEPOLIA ||
    !same(await rpc.getClassHashAt(BTC, 'latest'), BTC_CLASS) ||
    !same((await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_trusted_relayer' }, 'latest'))[0], account.address)) {
  throw new Error('Unexpected chain, TestBTC, or trusted relayer');
}
await rpc.getClassByHash(SWAP_CLASS);
const deployment = await account.deployContract({ classHash: SWAP_CLASS, constructorCalldata: [POOL, STRK, BTC] });
const swap = deployment.contract_address;
await accepted(deployment.transaction_hash);
if (!same(await rpc.getClassHashAt(swap, 'latest'), SWAP_CLASS)) throw new Error('Unexpected deployed swap class');
const mint = await account.execute({ contractAddress: BTC, entrypoint: 'mint', calldata: [swap, LIQUIDITY, 0n] }, { tip: 0n });
await accepted(mint.transaction_hash);
if ((await balance(BTC, swap)) < LIQUIDITY) throw new Error('TestBTC liquidity was not funded');
const result = { chain: 'SN_SEPOLIA', pool: POOL, inputToken: STRK, outputToken: BTC,
  swap, swapClassHash: SWAP_CLASS, deploymentTransaction: deployment.transaction_hash,
  fundingTransaction: mint.transaction_hash, testBTCLiquidityBaseUnits: LIQUIDITY.toString(),
  quote: '1 STRK to 1 TestBTC before the pool output fee; test only' };
writeFileSync(process.env.TORNADO_SWAP_DEPLOYMENT ?? '/home/ubuntu/tornado-relay/test-swap-deployment.json', JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
console.log(JSON.stringify(result));
