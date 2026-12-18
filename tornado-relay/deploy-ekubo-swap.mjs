// Declare and deploy the stateless Ekubo private swap executor on Sepolia.
// Use a funded test account; its key stays in a local, untracked account file.
import { readFileSync, writeFileSync } from 'node:fs';
import { Account, RpcProvider, constants, hash } from 'starknet';

const accountPath = process.env.TORNADO_DEPLOY_ACCOUNT;
if (!accountPath) throw new Error('Set TORNADO_DEPLOY_ACCOUNT to a local account JSON file');
const accounts = JSON.parse(readFileSync(accountPath, 'utf8'));
const accountConfig = accounts['alpha-sepolia']?.['final-tests-deployer'] ?? accounts;
const contract = JSON.parse(readFileSync('target/release/ekubo_swap_anonymizer_EkuboSwapAnonymizer.contract_class.json', 'utf8'));
const casm = JSON.parse(readFileSync('target/release/ekubo_swap_anonymizer_EkuboSwapAnonymizer.compiled_contract_class.json', 'utf8'));
const classHash = hash.computeContractClassHash(contract);
const rpc = new RpcProvider({ nodeUrl: process.env.SEPOLIA_POOL_RPC ?? 'https://139.99.46.107.sslip.io/rpc' });
if (await rpc.getChainId() !== constants.StarknetChainId.SN_SEPOLIA) throw new Error('Unexpected network');
const account = new Account({ provider: rpc, address: accountConfig.address,
  signer: accountConfig.privateKey ?? accountConfig.private_key, cairoVersion: '1' });
const accepted = async transactionHash => {
  const receipt = await rpc.waitForTransaction(transactionHash, { retryInterval: 4000,
    successStates: ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'] });
  if (!receipt.isSuccess()) throw new Error(`Transaction failed: ${transactionHash}`);
};
let declareTransaction = null;
try { await rpc.getClassByHash(classHash); }
catch (error) {
  if (!/Class hash not found|CLASS_HASH_NOT_FOUND/i.test(String(error))) throw error;
  const declaration = await account.declare({ contract, casm,
    compiledClassHash: hash.computeCompiledClassHash(casm) }, { tip: 0n });
  declareTransaction = declaration.transaction_hash;
  console.log(`Declared ${classHash}: ${declareTransaction}`);
  await accepted(declareTransaction);
}
const deployment = await account.deployContract({ classHash, constructorCalldata: [] }, { tip: 0n });
await accepted(deployment.transaction_hash);
if (BigInt(await rpc.getClassHashAt(deployment.contract_address, 'latest')) !== BigInt(classHash)) {
  throw new Error('Deployed class mismatch');
}
const result = { chain: 'SN_SEPOLIA', executor: deployment.contract_address, classHash,
  declareTransaction, deploymentTransaction: deployment.transaction_hash };
writeFileSync(process.env.TORNADO_EKUBO_DEPLOYMENT ?? 'tornado-relay/ekubo-swap-deployment.json',
  JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
