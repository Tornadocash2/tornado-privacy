import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { Account, CallData, RpcProvider, constants, hash, outsideExecution } from 'starknet';
import poolArtifact from '../target/release/privacy_Privacy.contract_class.json';
import { FEE_BPS, FEE_COLLECTOR, TOKENS, inspectDepositActions, rejectUnpaidDepositActions, validateSignedApproval } from './private-token-fee.mjs';
import { TEST_SWAP, TEST_SWAP_CLASS, TEST_BTC, inspectTestSwapActions } from './private-test-swap.mjs';
import { STRK, inspectEkuboSwapActions, quoteEkubo } from './private-ekubo-swap.mjs';

const POOL = '0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095';
const POOL_CLASS = '0x4b9ec2a4e47af4b9e9cd6f5ba8bcef86aeb4c648b52af08607bf8379ccfac43';
const OZ_ACCOUNT_CLASS = '0x5b4b537eaa2399e3aa99c4e2e0208ebd6c71bc1467938cd52c798c601e43564';
const PORT = 9903;
const MAX_BODY = 2_000_000;
const accountFile = process.env.TORNADO_RELAY_ACCOUNT ?? '/var/lib/tornado-relay/account.json';
const tokenFile = process.env.TORNADO_RELAY_TOKEN_FILE ?? '/var/lib/tornado-relay/token.txt';
const accountConfig = JSON.parse(readFileSync(accountFile, 'utf8'));
const token = readFileSync(tokenFile, 'utf8').trim();
if (token.length < 32) throw new Error('Relay configuration is incomplete');
if (BigInt(accountConfig.classHash) !== BigInt(OZ_ACCOUNT_CLASS)) throw new Error('Unexpected relayer account class');
const rpc = new RpcProvider({ nodeUrl: 'http://127.0.0.1:9081/rpc' });
const relayer = new Account({ provider: rpc, address: accountConfig.address, signer: accountConfig.privateKey, cairoVersion: '1' });
if (await rpc.getChainId() !== constants.StarknetChainId.SN_SEPOLIA) throw new Error('Unexpected network');
if (BigInt(await rpc.getClassHashAt(POOL, 'latest')) !== BigInt(POOL_CLASS)) throw new Error('Unexpected pool');
if (BigInt(await rpc.getClassHashAt(accountConfig.address, 'latest')) !== BigInt(OZ_ACCOUNT_CLASS)) throw new Error('Relayer account is not deployed');
const [trustedRelayer] = await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_trusted_relayer' }, 'latest');
const [configuredCollector] = await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_collector' }, 'latest');
const [configuredCallerFee] = await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_amount' }, 'latest');
if (BigInt(trustedRelayer) !== BigInt(accountConfig.address) || BigInt(configuredCollector) !== BigInt(FEE_COLLECTOR) ||
    BigInt(configuredCallerFee) !== 0n) throw new Error('Pool deposit gate is not configured');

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

async function privateTokenFeeCalls(provenCall, signedApproval) {
  const decoded = new CallData(poolArtifact.abi).decodeParameters(
    'core::array::Span::<privacy::actions::ServerAction>', provenCall.calldata);
  const signer = signedApproval?.signerAddress;
  const { token, gross, fee, net } = inspectDepositActions(decoded, signer);
  const now = Math.floor(Date.now() / 1000);
  const execution = validateSignedApproval(signedApproval, { relayer: accountConfig.address,
    pool: POOL, token: token.address, gross, selector: hash.getSelectorFromName('approve'), now });
  const [nonceValid] = await rpc.callContract({ contractAddress: signer,
    entrypoint: 'is_valid_outside_execution_nonce', calldata: [execution.nonce] }, 'latest');
  const [poolFee] = await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_amount', calldata: [] }, 'latest');
  const [poolCollector] = await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_collector', calldata: [] }, 'latest');
  if (BigInt(nonceValid) !== 1n || BigInt(poolFee) !== 0n || BigInt(poolCollector) !== BigInt(FEE_COLLECTOR)) {
    throw new Error('Outside nonce or pool fee state changed');
  }
  return { calls: [...outsideExecution.buildExecuteFromOutsideCall(signedApproval), provenCall],
    fee: { token: token.address, gross: gross.toString(), amount: fee.toString(), net: net.toString() } };
}

let submitting = false;
let quoting = false;
const quoteSelector = hash.getSelectorFromName('clear_minimum');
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
  if (req.method !== 'POST' || !['/submit', '/submit-private-token-fee', '/submit-test-swap',
    '/quote-ekubo', '/submit-ekubo-swap'].includes(req.url)) {
    response(res, 404, { error: 'Not found' });
    return;
  }
  if (!authorized(req.headers.authorization)) {
    response(res, 401, { error: 'Unauthorized' });
    return;
  }
  if (req.url === '/quote-ekubo') {
    if (submitting || quoting) { response(res, 409, { error: 'Relayer is busy' }); return; }
    quoting = true;
    try {
      const { amount } = await readBody(req);
      if (!/^[0-9]{1,19}$/.test(String(amount))) throw new Error('Invalid STRK amount');
      const quote = await quoteEkubo(rpc, relayer, amount, { selector: quoteSelector });
      response(res, 200, quote);
    } catch (error) {
      console.error('Quote failed:', error?.name ?? 'Error');
      response(res, 400, { error: 'Quote unavailable. Please try again shortly.' });
    } finally { quoting = false; }
    return;
  }
  if (submitting || quoting) {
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
    const isPrivateTokenFee = req.url === '/submit-private-token-fee';
    const isTestSwap = req.url === '/submit-test-swap';
    const isEkuboSwap = req.url === '/submit-ekubo-swap';
    const actions = new CallData(poolArtifact.abi).decodeParameters(
      'core::array::Span::<privacy::actions::ServerAction>', call.calldata);
    if (isEkuboSwap) {
      const { amount, minimum } = inspectEkuboSwapActions(actions);
      const quote = await quoteEkubo(rpc, relayer, amount, { selector: quoteSelector });
      const fresh = BigInt(quote.expectedGross);
      if (minimum > fresh || minimum < fresh * 95n / 100n) {
        throw new Error('Ekubo quote moved beyond the permitted 5% range. Review a fresh quote.');
      }
      if (BigInt((await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_collector' }, 'latest'))[0]) !== BigInt(FEE_COLLECTOR) ||
          BigInt((await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_amount' }, 'latest'))[0]) !== 0n) {
        throw new Error('Pool fee policy changed');
      }
      const [low, high] = await rpc.callContract({ contractAddress: STRK, entrypoint: 'balance_of', calldata: [POOL] }, 'latest');
      if (BigInt(low) + (BigInt(high) << 128n) < amount) throw new Error('Pool STRK balance is too low');
    } else if (isTestSwap) {
      const { amount } = inspectTestSwapActions(actions);
      if (BigInt(await rpc.getClassHashAt(TEST_SWAP, 'latest')) !== BigInt(TEST_SWAP_CLASS) ||
          BigInt((await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_collector' }, 'latest'))[0]) !== BigInt(FEE_COLLECTOR) ||
          BigInt((await rpc.callContract({ contractAddress: POOL, entrypoint: 'get_fee_amount' }, 'latest'))[0]) !== 0n) {
        throw new Error('Test swap or pool fee policy changed');
      }
      const [low, high] = await rpc.callContract({ contractAddress: TEST_BTC, entrypoint: 'balance_of', calldata: [TEST_SWAP] }, 'latest');
      const available = BigInt(low) + (BigInt(high) << 128n);
      if (available < amount) throw new Error('Test swap has insufficient TestBTC liquidity');
    } else if (!isPrivateTokenFee) rejectUnpaidDepositActions(actions);
    const privateFee = isPrivateTokenFee ? await privateTokenFeeCalls(call, payload.signedApproval) : null;
    const calls = privateFee?.calls ?? call;
    const tx = await relayer.execute(calls, { tip: 0n, proof: proof.data, proofFacts: proof.proofFacts });
    response(res, 200, { transactionHash: tx.transaction_hash, relayer: accountConfig.address,
      privateTokenFee: privateFee?.fee });
    console.log(`Submitted ${tx.transaction_hash}`);
  } catch (error) {
    // RPC errors can embed proofs, note identifiers, calldata, or signatures.
    // Keep those details out of both the public response and persistent logs.
    console.error('Submission failed:', error?.name ?? 'Error');
    response(res, 400, { error: 'Submission rejected. Check the note and transaction details, then retry.' });
  } finally {
    submitting = false;
  }
});
server.requestTimeout = 120_000;
server.listen(PORT, '127.0.0.1', () => console.log(`Tornado test relay listening on 127.0.0.1:${PORT}`));
