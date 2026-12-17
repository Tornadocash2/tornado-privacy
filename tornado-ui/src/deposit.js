import { Account, Contract, RpcProvider, constants, hash, stark } from 'starknet';
import { createPrivateTransfers, ProvingServiceProofProvider } from '../../sdk/dist/index.js';
import { ContractDiscoveryProvider } from '../../sdk/dist/internal/contract-discovery.js';
import { compute_note_id } from '../../sdk/dist/utils/hashes.js';
import poolArtifact from '../../target/release/privacy_Privacy.contract_class.json';
import { FEE_BPS, FEE_COLLECTOR, TOKENS, feeFor } from '../../tornado-relay/private-token-fee.mjs';

const POOL = '0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095';
const POOL_CLASS = '0x4b9ec2a4e47af4b9e9cd6f5ba8bcef86aeb4c648b52af08607bf8379ccfac43';
const RELAYER = '0x16502539acd40372021d1b79a1adb08cd607f5e48182958d85eeb47b934e3bd';
const CHAIN_ID = constants.StarknetChainId.SN_SEPOLIA;
const UNIT = 10n ** 18n;
const $ = id => document.getElementById(id);
const el = {
  depositTab: $('deposit-tab'), withdrawTab: $('withdraw-tab'), depositView: $('deposit-view'), withdrawView: $('withdraw-view'),
  file: $('deposit-account-file'), uploadTitle: $('deposit-upload-title'), accountDetails: $('deposit-account-details'),
  address: $('deposit-address'), token: $('deposit-token'), amount: $('deposit-amount'), unit: $('deposit-unit'),
  form: $('deposit-form'), reviewButton: $('deposit-review-button'), walletBalance: $('deposit-wallet-balance'), amountHelp: $('deposit-amount-help'),
  netLarge: $('deposit-net-large'), netUnit: $('deposit-net-unit'), feePreview: $('deposit-fee-preview'),
  statusPanel: $('deposit-status-panel'), statusText: $('deposit-status-text'), transactionLink: $('deposit-transaction-link'),
  download: $('deposit-download-note'), dialog: $('deposit-review-dialog'), reviewAddress: $('deposit-review-address'),
  reviewGross: $('deposit-review-gross'), reviewFee: $('deposit-review-fee'), reviewNet: $('deposit-review-net'),
  confirm: $('deposit-confirm-button'),
};
const state = { credentials: null, policy: null, busy: false, notePackage: null };
const same = (a, b) => a != null && b != null && BigInt(a) === BigInt(b);
const hex = value => `0x${BigInt(value).toString(16)}`;
const format = value => {
  const whole = value / UNIT;
  const fraction = (value % UNIT).toString().padStart(18, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
};
function parseAmount(input) {
  const text = input.trim();
  if (!/^(?:(?:0|[1-9]\d*)(?:\.\d{0,18})?|\.\d{1,18})$/.test(text)) {
    throw new Error('Enter a positive amount with at most 18 decimal places.');
  }
  const [whole, fraction = ''] = text.split('.');
  const value = BigInt(whole || '0') * UNIT + BigInt(fraction.padEnd(18, '0') || '0');
  feeFor(value);
  return value;
}
const token = () => TOKENS.find(item => same(item.address, el.token.value));
function quote() {
  const selected = token();
  if (!selected) throw new Error('Choose a supported token.');
  const gross = parseAmount(el.amount.value);
  const fee = feeFor(gross);
  return { selected, gross, fee, net: gross - fee };
}
function status(message, kind = '') {
  el.statusPanel.classList.remove('hidden');
  el.statusText.className = kind;
  el.statusText.textContent = message;
}
function busy(value) {
  state.busy = value;
  updateReviewButton();
  el.confirm.disabled = value;
}
function updateReviewButton() {
  let validAmount = false;
  try { quote(); validAmount = true; } catch { /* Wait for a valid amount. */ }
  el.reviewButton.disabled = state.busy || !state.credentials || !state.policy || !validAmount;
}
function renderPreview() {
  const selected = token();
  el.unit.textContent = selected?.symbol ?? 'Token';
  el.netUnit.textContent = selected ? `${selected.symbol} private note` : 'Private note';
  try {
    const { fee, net } = quote();
    el.feePreview.textContent = `${format(fee)} ${selected.symbol}`;
    el.netLarge.textContent = format(net);
    el.amountHelp.textContent = 'The fee comes out of this amount. The remaining balance becomes a private note.';
    el.amountHelp.classList.remove('error');
  } catch {
    el.feePreview.textContent = '—';
    el.netLarge.textContent = '—';
    if (el.amount.value.trim()) {
      el.amountHelp.textContent = 'Enter a positive amount with at most 18 decimal places and enough left after the 1% fee.';
      el.amountHelp.classList.add('error');
    } else {
      el.amountHelp.textContent = 'The fee comes out of this amount. The remaining balance becomes a private note.';
      el.amountHelp.classList.remove('error');
    }
  }
  updateReviewButton();
}
function parseCredentials(data) {
  if (!data || typeof data !== 'object' || (data.network && data.network !== 'Starknet Sepolia')) {
    throw new Error('Choose a Starknet Sepolia test account or note file.');
  }
  const address = data.address ?? data.recipientAddress;
  const privateKey = data.privateKey ?? data.recipientAccountPrivateKey;
  const viewingKey = data.viewingKey ?? data.recipientViewingKey;
  if (![address, privateKey, viewingKey].every(value => typeof value === 'string' && /^0x[0-9a-fA-F]+$/.test(value))) {
    throw new Error('The file needs address, privateKey, and viewingKey fields. A Tornado note file also works.');
  }
  if (BigInt(address) <= 0n || BigInt(address) >= 2n ** 251n || BigInt(viewingKey) <= 0n) {
    throw new Error('The account address or viewing key is invalid.');
  }
  if (data.poolAddress && !same(data.poolAddress, POOL)) throw new Error('This file belongs to another pool.');
  return { address: hex(address), privateKey, viewingKey };
}
const rpc = () => new RpcProvider({ nodeUrl: `${location.origin}/rpc` });
const balanceOf = async (provider, tokenAddress, address) => {
  const values = await provider.callContract({ contractAddress: tokenAddress, entrypoint: 'balance_of', calldata: [address] }, 'latest');
  return BigInt(values[0]) + (BigInt(values[1]) << 128n);
};
const poolCall = (provider, entrypoint) => provider.callContract({ contractAddress: POOL, entrypoint, calldata: [] }, 'latest');
async function refreshBalance() {
  if (!state.credentials || !token()) return;
  el.walletBalance.textContent = 'Checking…';
  try { el.walletBalance.textContent = `${format(await balanceOf(rpc(), token().address, state.credentials.address))} ${token().symbol}`; }
  catch { el.walletBalance.textContent = 'Unavailable'; }
}
async function loadPolicy() {
  const response = await fetch(`${location.origin}/relay/fee-policy`, { cache: 'no-store' });
  if (!response.ok) throw new Error('The fee relay is unavailable.');
  const policy = await response.json();
  if (policy.chain !== 'SN_SEPOLIA' || !same(policy.pool, POOL) || !same(policy.relayer, RELAYER) ||
      !same(policy.collector, FEE_COLLECTOR) || BigInt(policy.basisPoints) !== FEE_BPS ||
      !Array.isArray(policy.tokens) || policy.tokens.length !== TOKENS.length ||
      TOKENS.some(item => !policy.tokens.some(remote => same(remote.address, item.address) &&
        remote.decimals === item.decimals && remote.symbol === item.symbol))) {
    throw new Error('The relay fee policy differs from this page.');
  }
  state.policy = policy;
  busy(false);
}

for (const item of TOKENS) {
  const option = document.createElement('option');
  option.value = item.address;
  option.textContent = item.symbol;
  el.token.append(option);
}
renderPreview();
function showMode(mode) {
  const deposit = mode !== 'withdraw';
  el.depositView.classList.toggle('hidden', !deposit);
  el.withdrawView.classList.toggle('hidden', deposit);
  el.depositTab.classList.toggle('active', deposit);
  el.withdrawTab.classList.toggle('active', !deposit);
  el.depositTab.setAttribute('aria-pressed', String(deposit));
  el.withdrawTab.setAttribute('aria-pressed', String(!deposit));
}
el.depositTab.addEventListener('click', () => { showMode('deposit'); history.replaceState(null, '', '#deposit'); });
el.withdrawTab.addEventListener('click', () => { showMode('withdraw'); history.replaceState(null, '', '#withdraw'); });
window.addEventListener('hashchange', () => showMode(location.hash === '#withdraw' ? 'withdraw' : 'deposit'));
showMode(location.hash === '#withdraw' ? 'withdraw' : 'deposit');
el.file.addEventListener('change', async () => {
  state.credentials = null;
  state.notePackage = null;
  el.download.classList.add('hidden');
  el.accountDetails.classList.add('hidden');
  busy(false);
  const file = el.file.files?.[0];
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error('The account file is too large.');
    state.credentials = parseCredentials(JSON.parse(await file.text()));
    el.uploadTitle.textContent = file.name;
    el.address.textContent = state.credentials.address;
    el.accountDetails.classList.remove('hidden');
    busy(false);
    await refreshBalance();
    status('Test account loaded. Choose a token and amount.');
  } catch (error) { status(error.message || 'Could not read account file.', 'error'); }
});
el.token.addEventListener('change', () => { renderPreview(); void refreshBalance(); });
el.amount.addEventListener('input', renderPreview);
el.form.addEventListener('submit', event => {
  event.preventDefault();
  try {
    if (!state.credentials || !state.policy) throw new Error('Load a test account and fee policy first.');
    const { selected, gross, fee, net } = quote();
    el.reviewAddress.textContent = state.credentials.address;
    el.reviewGross.textContent = `${format(gross)} ${selected.symbol}`;
    el.reviewFee.textContent = `${format(fee)} ${selected.symbol}`;
    el.reviewNet.textContent = `${format(net)} ${selected.symbol}`;
    el.dialog.showModal();
  } catch (error) { status(error.message, 'error'); }
});

el.confirm.addEventListener('click', async () => {
  if (state.busy || !state.credentials || !state.policy) return;
  el.dialog.close();
  busy(true);
  const credentials = state.credentials;
  try {
    const { selected, gross, fee, net } = quote();
    const provider = rpc();
    const account = new Account({ provider, address: credentials.address, signer: credentials.privateKey, cairoVersion: '1' });
    status('Checking testnet account, token balance, and pool fee.');
    if (await provider.getChainId() !== CHAIN_ID || !same(await provider.getClassHashAt(POOL, 'latest'), POOL_CLASS) ||
        await account.getSnip9Version() !== '2') throw new Error('Unexpected pool or account. This account needs outside execution v2.');
    if (!same((await poolCall(provider, 'get_fee_amount'))[0], 0n) ||
        !same((await poolCall(provider, 'get_fee_collector'))[0], FEE_COLLECTOR) ||
        !same((await poolCall(provider, 'get_trusted_relayer'))[0], RELAYER)) {
      throw new Error('The pool deposit gate or fee policy changed. Deposit stopped.');
    }
    if (await balanceOf(provider, selected.address, credentials.address) < gross) {
      throw new Error(`The wallet needs ${format(gross)} ${selected.symbol} for this deposit.`);
    }
    const poolContract = new Contract({ abi: poolArtifact.abi, address: POOL, providerOrAccount: provider });
    const transfers = createPrivateTransfers({ account,
      viewingKeyProvider: { getViewingKey: async () => BigInt(credentials.viewingKey) },
      provingProvider: new ProvingServiceProofProvider(`${location.origin}/prover`, CHAIN_ID,
        { requestTimeoutMs: 1_800_000, retry: { maxRetries: 0 } }),
      discoveryProvider: new ContractDiscoveryProvider(poolContract), poolContractAddress: POOL });
    const provingBlock = await provider.getBlockNumber() - 12;
    status(`Generating the private deposit proof on the eight core VPS at block ${provingBlock}. This can take a few minutes.`);
    const { call, proof } = (await transfers.build({ autoRegister: true, autoSetup: true,
      autoDiscover: { notes: 'refresh', channels: 'refresh' }, provingBlockId: provingBlock })
      .with(selected.address).deposit({ amount: gross }).withdraw({ amount: fee, recipient: FEE_COLLECTOR })
      .surplusTo(credentials.address, false).execute({ provingBlockId: provingBlock })).callAndProof;
    if (!same(call.contractAddress, POOL) || call.entrypoint !== 'apply_actions' ||
        !proof.data || proof.proofFacts?.length !== 9 || !same(proof.proofFacts[4], provingBlock)) {
      throw new Error('The prover returned an unexpected deposit proof.');
    }
    if (provingBlock + 450 <= await provider.getBlockNumber() + 10) throw new Error('Proof expired. Please try again.');
    const now = Math.floor(Date.now() / 1000);
    const signed = await account.getOutsideTransaction({ caller: RELAYER,
      execute_after: now - 60, execute_before: now + 900 },
    { contractAddress: selected.address, entrypoint: 'approve', calldata: [POOL, gross.toString(), '0'] }, '2');
    const signedApproval = { ...signed, signature: stark.signatureToHexArray(signed.signature) };
    status('Submitting the deposit and private 1% fee through the VPS relayer.');
    const relayResponse = await fetch(`${location.origin}/relay/submit-private-token-fee`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ call, proof: { data: proof.data, proofFacts: proof.proofFacts }, signedApproval }),
      signal: AbortSignal.timeout(120_000),
    });
    const result = await relayResponse.json();
    if (!relayResponse.ok || !result.transactionHash || !same(result.relayer, RELAYER) ||
        !same(result.privateTokenFee?.token, selected.address) ||
        !same(result.privateTokenFee?.amount, fee) || !same(result.privateTokenFee?.net, net)) {
      throw new Error(`Relay rejected deposit: ${String(result.error || 'unexpected response').slice(0, 300)}`);
    }
    el.transactionLink.href = `https://sepolia.voyager.online/tx/${result.transactionHash}`;
    el.transactionLink.classList.remove('hidden');
    status('Deposit submitted. Waiting for Sepolia confirmation.');
    const receipt = await provider.waitForTransaction(result.transactionHash, {
      retryInterval: 4000, successStates: ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'],
    });
    if (!receipt.isSuccess()) throw new Error('The deposit did not succeed. Check its transaction link.');
    const poolEvents = receipt.events.filter(event => same(event.from_address, POOL));
    const depositEvent = poolEvents.find(event => same(event.keys[0], hash.getSelectorFromName('Deposit')) &&
      same(event.keys[1], credentials.address) && same(event.keys[2], selected.address) && same(event.data[0], gross));
    const feeEvent = poolEvents.find(event => same(event.keys[0], hash.getSelectorFromName('Withdrawal')) &&
      same(event.keys[1], FEE_COLLECTOR) && same(event.keys[2], selected.address) && same(event.data[3], fee));
    const created = poolEvents.find(event => same(event.keys[0], hash.getSelectorFromName('EncNoteCreated')));
    if (!depositEvent || !feeEvent || !created) throw new Error('Deposit settled, but its events need review. Use the transaction link.');
    status('Deposit confirmed. Finding the new private note.');
    let note;
    for (let attempt = 0; attempt < 12 && !note; attempt++) {
      const notes = (await transfers.discoverNotes()).notes.get(BigInt(selected.address)) ?? [];
      note = notes.find(candidate => same(candidate.id, created.keys[1]));
      if (!note) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (!note || !same(note.amount, net) || note.open !== false ||
        !same(compute_note_id(BigInt(note.witness.channelKey), BigInt(selected.address), note.witness.nonce), note.id)) {
      throw new Error('Deposit succeeded, but the private note is not indexed yet. Keep the transaction link and retry note discovery.');
    }
    state.notePackage = { network: 'Starknet Sepolia', poolAddress: POOL,
      tokenAddress: selected.address, tokenSymbol: selected.symbol, amountBaseUnits: net.toString(),
      noteId: hex(note.id), recipientAddress: credentials.address,
      recipientAccountPrivateKey: credentials.privateKey, recipientViewingKey: credentials.viewingKey,
      witness: { channelKey: hex(note.witness.channelKey), nonce: Number(note.witness.nonce), r: hex(note.witness.r) },
      depositTransaction: result.transactionHash,
      ...(selected.symbol === 'TestBTC' ? { testBTCToken: selected.address, amountTestBTC: format(net) } : {}),
    };
    el.download.classList.remove('hidden');
    await refreshBalance();
    status(`${format(net)} ${selected.symbol} is private. Download the note file before leaving this page.`, 'success');
  } catch (error) { status(error.message || 'Deposit failed.', 'error'); }
  finally { busy(false); }
});

el.download.addEventListener('click', () => {
  if (!state.notePackage) return;
  const body = new Blob([`${JSON.stringify(state.notePackage, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(body);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `tornado-sepolia-${state.notePackage.tokenSymbol.toLowerCase()}-${state.notePackage.noteId.slice(2, 12)}.json`;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});

void loadPolicy().catch(error => status(error.message || 'Could not load the fee policy.', 'error'));
