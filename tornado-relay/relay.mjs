import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { Account, CallData, RpcProvider, constants, hash, outsideExecution } from 'starknet';
import poolArtifact from '../target/release/privacy_Privacy.contract_class.json';
import { FEE_BPS, FEE_COLLECTOR, TOKENS, inspectDepositActions } from './private-token-fee.mjs';

const POOL = '0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095';
const POOL_CLASS = '0x3b507b234b12bc858fa4bf66ad63fd18aaea60e69f5bf4cc79f4bd22e87f7c4';
const OZ_ACCOUNT_CLASS = '0x5b4b537eaa2399e3aa99c4e2e0208ebd6c71bc1467938cd52c798c601e43564';
const STRK = '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';
const FEE = 10n ** 18n;
const TEST_DEPOSITOR = '0x1e386ab46dd51b78cbd80ac50d2698c810b6945ac4b7d0bcd9a3ed438608c82';
const TEST_DEPOSIT = 10n ** 16n;
const GOVERNOR_ROLE = hash.getSelectorFromName('ROLE_APP_GOVERNOR');
const PORT = 9903;
const MAX_BODY = 2_000_000;
const accountFile = process.env.TORNADO_RELAY_ACCOUNT ?? '/home/ubuntu/tornado-relay/account.json';
const tokenFile = process.env.TORNADO_RELAY_TOKEN_FILE ?? '/home/ubuntu/tornado-relay/token.txt';
const accountConfig = JSON.parse(readFileSync(accountFile, 'utf8'));
const token = readFileSync(tokenFile, 'utf8').trim();
const rpcKey = process.env.ALCHEMY_RPC_KEY;
if (!rpcKey || !/^[A-Za-z0-9_-]+$/.test(rpcKey) || token.length < 32) throw new Error('Relay configuration is incomplete');
if (BigInt(accountConfig.classHash) !== BigInt(OZ_ACCOUNT_CLASS)) throw new Error('Unexpected relayer account class');
const rpc = new RpcProvider({ nodeUrl: `https://starknet-sepolia.g.alchemy.com/starknet/version/rpc/v0_10/${rpcKey}` });
const relayer = new Account({ provider: rpc, address: accountConfig.address, signer: accountConfig.privateKey, cairoVersion: '1' });
if (await rpc.getChainId() !== constants.StarknetChainId.SN_SEPOLIA) throw new Error('Unexpected network');
if (BigInt(await rpc.getClassHashAt(POOL, 'latest')) !== BigInt(POOL_CLASS)) throw new Error('Unexpected pool');
if (BigInt(await rpc.getClassHashAt(accountConfig.address, 'latest')) !== BigInt(OZ_ACCOUNT_CLASS)) throw new Error('Relayer account is not deployed');

function response(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(body);
}

function authorized(header) {
  const provided = typeof header === 'string' ? header : '';
  const a = Buffer.from(provided);
  const b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(req) {
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > MAX_BODY) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function checkPayload(value) {
  const { call, proof } = value ?? {};
  if (!call || !proof || BigInt(call.contractAddress) !== BigInt(POOL) || call.entrypoint !== 'apply_actions') {
    throw new Error('Only the pinned test pool apply_actions call is accepted');
  }
  if (!Array.isArray(call.calldata) || call.calldata.length < 1 || call.calldata.length > 10_000 ||
      call.calldata.some(item => !/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(String(item)))) {
    throw new Error('Invalid pool calldata');
  }
  if (typeof proof.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(proof.data) || proof.data.length > 1_500_000 ||
      !Array.isArray(proof.proofFacts) || proof.proofFacts.length !== 9 ||
      proof.proofFacts.some(item => !/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(String(item)))) {
    throw new Error('Invalid proof');
  }
  return { call, proof };
}

async function feeDepositCalls(provenCall) {
  const poolCall = (entrypoint, calldata = []) => ({ contractAddress: POOL, entrypoint, calldata });
  const read = (contractAddress, entrypoint, calldata = []) => rpc.callContract({ contractAddress, entrypoint, calldata }, 'latest');
  const [fee] = await read(POOL, 'get_fee_amount');
  const [collector] = await read(POOL, 'get_fee_collector');
  const [hasGovernor] = await read(POOL, 'has_role', [GOVERNOR_ROLE, accountConfig.address]);
  const [allowanceLow, allowanceHigh] = await read(STRK, 'allowance', [accountConfig.address, POOL]);
  const allowance = BigInt(allowanceLow) + (BigInt(allowanceHigh) << 128n);
  if (BigInt(fee) !== 0n || BigInt(collector) !== 0n || BigInt(hasGovernor) !== 1n || allowance !== FEE) {
    throw new Error('Fee deposit preconditions changed');
  }
  return [
    poolCall('set_fee_collector', [FEE_COLLECTOR]),
    poolCall('set_fee_amount', [FEE.toString()]),
    provenCall,
    poolCall('set_fee_amount', ['0']),
    poolCall('set_fee_collector', ['0']),
    poolCall('renounce', [GOVERNOR_ROLE]),
  ];
}

async function depositorPaidCalls(provenCall, signedPayment) {
  const execution = signedPayment?.outsideExecution;
  const calls = execution?.calls;
  const signature = signedPayment?.signature;
  const equal = (a, b) => a != null && b != null && BigInt(a) === BigInt(b);
  const numeric = value => typeof value === 'string' && /^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(value);
  if (!equal(signedPayment?.signerAddress, TEST_DEPOSITOR) || signedPayment.version !== '2' ||
      !equal(execution?.caller, accountConfig.address) || !numeric(execution?.nonce) ||
      !Array.isArray(signature) || signature.length !== 2 || !signature.every(numeric) ||
      !Array.isArray(calls) || calls.length !== 2 ||
      !calls.every(call => Array.isArray(call.calldata) && call.calldata.length === 3 && call.calldata.every(numeric))) {
    throw new Error('Invalid signed depositor payment');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(execution.execute_after) || !Number.isSafeInteger(execution.execute_before) ||
      execution.execute_after > now || execution.execute_before <= now || execution.execute_before > now + 900) {
    throw new Error('Signed payment is outside its short validity window');
  }
  const [approval, payment] = calls;
  if (!equal(approval.to, STRK) || !equal(approval.selector, hash.getSelectorFromName('approve')) ||
      !equal(approval.calldata[0], POOL) || !equal(approval.calldata[1], TEST_DEPOSIT) ||
      !equal(approval.calldata[2], 0) || !equal(payment.to, STRK) ||
      !equal(payment.selector, hash.getSelectorFromName('transfer')) ||
      !equal(payment.calldata[0], accountConfig.address) || !equal(payment.calldata[1], FEE) ||
      !equal(payment.calldata[2], 0)) {
    throw new Error('Signed calls differ from the exact test deposit and fee');
  }
  if (BigInt((await rpc.callContract({ contractAddress: TEST_DEPOSITOR,
    entrypoint: 'is_valid_outside_execution_nonce', calldata: [execution.nonce] }, 'latest'))[0]) !== 1n) {
    throw new Error('Signed payment nonce has already been used');
  }
  const read = (contractAddress, entrypoint, calldata = []) => rpc.callContract({ contractAddress, entrypoint, calldata }, 'latest');
  const [fee] = await read(POOL, 'get_fee_amount');
  const [collector] = await read(POOL, 'get_fee_collector');
  const [hasGovernor] = await read(POOL, 'has_role', [GOVERNOR_ROLE, accountConfig.address]);
  const [allowanceLow, allowanceHigh] = await read(STRK, 'allowance', [accountConfig.address, POOL]);
  if (BigInt(fee) !== 0n || BigInt(collector) !== 0n || BigInt(hasGovernor) !== 1n ||
      BigInt(allowanceLow) + (BigInt(allowanceHigh) << 128n) !== 0n) {
    throw new Error('Depositor-paid fee preconditions changed');
  }
  return [
    ...outsideExecution.buildExecuteFromOutsideCall(signedPayment),
    { contractAddress: STRK, entrypoint: 'approve', calldata: [POOL, FEE.toString(), '0'] },
    { contractAddress: POOL, entrypoint: 'set_fee_collector', calldata: [FEE_COLLECTOR] },
    { contractAddress: POOL, entrypoint: 'set_fee_amount', calldata: [FEE.toString()] },
    provenCall,
    { contractAddress: POOL, entrypoint: 'set_fee_amount', calldata: ['0'] },
    { contractAddress: POOL, entrypoint: 'set_fee_collector', calldata: ['0'] },
    { contractAddress: POOL, entrypoint: 'renounce', calldata: [GOVERNOR_ROLE] },
  ];
}

async function privateTokenFeeCalls(provenCall, signedApproval) {
  const decoded = new CallData(poolArtifact.abi).decodeParameters(
    'core::array::Span::<privacy::actions::ServerAction>', provenCall.calldata);
  const signer = signedApproval?.signerAddress;
  const { token, gross, fee, net } = inspectDepositActions(decoded, signer);
  const execution = signedApproval?.outsideExecution;
  const approval = execution?.calls?.[0];
  const numeric = value => typeof value === 'string' && /^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(value);
  const equal = (a, b) => a != null && b != null && BigInt(a) === BigInt(b);
  const now = Math.floor(Date.now() / 1000);
  if (!numeric(signer) || signedApproval.version !== '2' ||
      !equal(execution?.caller, accountConfig.address) || !numeric(execution?.nonce) ||
      !Number.isSafeInteger(execution.execute_after) || !Number.isSafeInteger(execution.execute_before) ||
      execution.execute_after > now || execution.execute_before <= now || execution.execute_before > now + 900 ||
      !Array.isArray(signedApproval.signature) || signedApproval.signature.length !== 2 ||
      !signedApproval.signature.every(numeric) || execution.calls.length !== 1 ||
      !equal(approval.to, token.address) || !equal(approval.selector, hash.getSelectorFromName('approve')) ||
      !Array.isArray(approval.calldata) || approval.calldata.length !== 3 ||
      !equal(approval.calldata[0], POOL) || !equal(approval.calldata[1], gross) ||
      !equal(approval.calldata[2], 0)) {
    throw new Error('Signed approval does not match the fee-paying deposit');
  }
  const [nonceValid] = await rpc.callContract({ contractAddress: signer,
    entrypoint: 'is_valid_outside_execution_nonce', calldata: [execution.nonce] }, 'latest');
  const [poolFee] = await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_amount', calldata: [] }, 'latest');
  const [poolCollector] = await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_collector', calldata: [] }, 'latest');
  if (BigInt(nonceValid) !== 1n || BigInt(poolFee) !== 0n || BigInt(poolCollector) !== 0n) {
    throw new Error('Outside nonce or pool fee state changed');
  }
  return { calls: [...outsideExecution.buildExecuteFromOutsideCall(signedApproval), provenCall],
    fee: { token: token.address, gross: gross.toString(), amount: fee.toString(), net: net.toString() } };
}

let submitting = false;
const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    response(res, 200, { status: 'ready', chain: 'SN_SEPOLIA', pool: POOL, relayer: accountConfig.address, busy: submitting });
    return;
  }
  if (req.method === 'GET' && req.url === '/fee-policy') {
    response(res, 200, { chain: 'SN_SEPOLIA', pool: POOL, relayer: accountConfig.address,
      collector: FEE_COLLECTOR, basisPoints: Number(FEE_BPS), tokens: TOKENS });
    return;
  }
  if (req.method !== 'POST' || !['/submit', '/submit-fee-deposit', '/submit-depositor-paid-strk',
    '/submit-private-token-fee'].includes(req.url)) {
    response(res, 404, { error: 'Not found' });
    return;
  }
  if (!authorized(req.headers.authorization)) {
    response(res, 401, { error: 'Unauthorized' });
    return;
  }
  if (submitting) {
    response(res, 409, { error: 'Relayer is busy' });
    return;
  }
  submitting = true;
  try {
    const payload = await readBody(req);
    const { call, proof } = checkPayload(payload);
    if (BigInt(await rpc.getClassHashAt(POOL, 'latest')) !== BigInt(POOL_CLASS)) throw new Error('Pool class changed');
    const head = await rpc.getBlockNumber();
    const provingBlock = Number(BigInt(proof.proofFacts[4]));
    if (head < provingBlock + 10 || head >= provingBlock + 450) throw new Error('Proof block is too new or expired');
    const isFeeDeposit = req.url === '/submit-fee-deposit';
    const isDepositorPaid = req.url === '/submit-depositor-paid-strk';
    const isPrivateTokenFee = req.url === '/submit-private-token-fee';
    const privateFee = isPrivateTokenFee ? await privateTokenFeeCalls(call, payload.signedApproval) : null;
    const calls = privateFee?.calls ?? (isDepositorPaid ? await depositorPaidCalls(call, payload.signedPayment) :
      isFeeDeposit ? await feeDepositCalls(call) : call);
    const tx = await relayer.execute(calls, { tip: 0n, proof: proof.data, proofFacts: proof.proofFacts });
    response(res, 200, { transactionHash: tx.transaction_hash, relayer: accountConfig.address,
      feeDeposit: isFeeDeposit, depositorPaid: isDepositorPaid, privateTokenFee: privateFee?.fee });
    console.log(`Submitted ${tx.transaction_hash}`);
  } catch (error) {
    const detail = String(error.message).replace(/[A-Za-z0-9+/]{160,}={0,2}/g, '[proof omitted]').slice(-700);
    console.error(`Submission failed: ${detail}`);
    response(res, 400, { error: detail });
  } finally {
    submitting = false;
  }
});
server.requestTimeout = 120_000;
server.listen(PORT, '127.0.0.1', () => console.log(`Tornado test relay listening on 127.0.0.1:${PORT}`));
