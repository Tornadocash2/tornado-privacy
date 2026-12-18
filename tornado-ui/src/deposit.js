import { Account, Contract, RpcProvider, constants, ec, hash, stark } from 'starknet';
import { createPrivateTransfers, ProvingServiceProofProvider } from '../../sdk/dist/index.js';
import { ContractDiscoveryProvider } from '../../sdk/dist/internal/contract-discovery.js';
import { compute_note_id } from '../../sdk/dist/utils/hashes.js';
import poolArtifact from '../../target/release/privacy_Privacy.contract_class.json';
import { FEE_BPS, FEE_COLLECTOR, TOKENS, feeFor } from '../../tornado-relay/private-token-fee.mjs';
import { derivePublicKey, generateRandom } from '../../sdk/dist/utils/crypto.js';
import { watchWalletChoices, connectWallet, currentWallet, downloadJson, proofSigner } from './wallet.js';

const POOL = '0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095';
const POOL_CLASS = '0x4b9ec2a4e47af4b9e9cd6f5ba8bcef86aeb4c648b52af08607bf8379ccfac43';
const RELAYER = '0x16502539acd40372021d1b79a1adb08cd607f5e48182958d85eeb47b934e3bd';
const OZ_ACCOUNT_CLASS = '0x5b4b537eaa2399e3aa99c4e2e0208ebd6c71bc1467938cd52c798c601e43564';
const CHAIN_ID = constants.StarknetChainId.SN_SEPOLIA;
const UNIT = 10n ** 18n;
const $ = id => document.getElementById(id);
const el = {
  depositTab: $('deposit-tab'), withdrawTab: $('withdraw-tab'), depositView: $('deposit-view'), withdrawView: $('withdraw-view'),
  file: $('deposit-account-file'), uploadTitle: $('deposit-upload-title'), accountDetails: $('deposit-account-details'),
  walletChoice: $('deposit-wallet-choice'), connectWallet: $('deposit-connect-wallet'),
  connectStatus: $('deposit-connect-status'),
  recovery: $('deposit-recovery'), saveRecovery: $('deposit-save-recovery'),
  recoveryConfirmed: $('deposit-recovery-confirmed'), existingKeyHelp: $('deposit-existing-key-help'),
  address: $('deposit-address'), token: $('deposit-token'), amount: $('deposit-amount'), unit: $('deposit-unit'),
  form: $('deposit-form'), reviewButton: $('deposit-review-button'), walletBalance: $('deposit-wallet-balance'), amountHelp: $('deposit-amount-help'),
  netLarge: $('deposit-net-large'), netUnit: $('deposit-net-unit'), feePreview: $('deposit-fee-preview'),
  statusPanel: $('deposit-status-panel'), statusText: $('deposit-status-text'), transactionLink: $('deposit-transaction-link'),
  download: $('deposit-download-note'), dialog: $('deposit-review-dialog'), reviewAddress: $('deposit-review-address'),
  reviewGross: $('deposit-review-gross'), reviewFee: $('deposit-review-fee'), reviewNet: $('deposit-review-net'),
  confirm: $('deposit-confirm-button'),
};
const state = { credentials: null, noteAccount: null, policy: null, busy: false, notePackage: null,
  recoveryDownloaded: false };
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
  const ready = state.credentials && state.noteAccount && state.recoveryDownloaded &&
    el.recoveryConfirmed.checked && (state.credentials.privateKey ||
      same(currentWallet()?.address, state.credentials.address));
  el.reviewButton.disabled = state.busy || !ready || !state.policy || !validAmount;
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
function newNoteAccount() {
  const privateKey = hex(generateRandom());
  const viewingKey = hex(generateRandom() % (ec.starkCurve.CURVE.n / 2n - 1n) + 1n);
  const publicKey = ec.starkCurve.getStarkKey(privateKey);
  const address = hash.calculateContractAddressFromHash(publicKey, OZ_ACCOUNT_CLASS, [publicKey], 0);
  return { address, privateKey, viewingKey, publicKey };
}
function parseNoteAccount(data) {
  const privateKey = data?.recipientAccountPrivateKey;
  const viewingKey = data?.recipientViewingKey;
  const publicKey = data?.publicKey;
  const address = data?.recipientAddress;
  if (![privateKey, viewingKey, publicKey, address].every(value => typeof value === 'string' && /^0x[0-9a-fA-F]+$/.test(value)) ||
      BigInt(viewingKey) <= 0n || BigInt(viewingKey) >= ec.starkCurve.CURVE.n / 2n ||
      !same(data.accountClassHash, OZ_ACCOUNT_CLASS) ||
      !same(ec.starkCurve.getStarkKey(privateKey), publicKey) ||
      !same(hash.calculateContractAddressFromHash(publicKey, OZ_ACCOUNT_CLASS, [publicKey], 0), address)) {
    throw new Error('The note account recovery file is invalid.');
  }
  return { address: hex(address), privateKey, viewingKey, publicKey };
}
function parseCredentials(data) {
  if (!data || typeof data !== 'object' || (data.network && data.network !== 'Starknet Sepolia')) {
    throw new Error('Choose a Starknet Sepolia test account or note file.');
  }
  const setup = data.format === 'tornado-note-setup-v1';
  const walletTransfer = setup && data.fundingMode === 'wallet-transfer';
  const address = setup ? data.depositorAddress : data.address ?? data.recipientAddress;
  const privateKey = setup ? null : data.privateKey ?? data.recipientAccountPrivateKey;
  const viewingKey = walletTransfer ? data.recipientViewingKey :
    setup ? data.depositorViewingKey : data.viewingKey ?? data.recipientViewingKey;
  if (![address, viewingKey].every(value => typeof value === 'string' && /^0x[0-9a-fA-F]+$/.test(value)) ||
      (privateKey != null && (typeof privateKey !== 'string' || !/^0x[0-9a-fA-F]+$/.test(privateKey)))) {
    throw new Error('The file needs an address and viewing key. Earlier test account files can include a private key.');
  }
  if (BigInt(address) <= 0n || BigInt(address) >= 2n ** 251n || BigInt(viewingKey) <= 0n) {
    throw new Error('The account address or viewing key is invalid.');
  }
  if (data.poolAddress && !same(data.poolAddress, POOL)) throw new Error('This file belongs to another pool.');
  const fileToken = data.tokenAddress ?? data.testBTCToken;
  const matchedToken = fileToken == null ? null : TOKENS.find(item => same(item.address, fileToken));
  if (fileToken != null && !matchedToken) throw new Error('This file names a token outside this test pool.');
  return { address: hex(address), privateKey, viewingKey, tokenAddress: matchedToken?.address,
    noteAccount: setup ? parseNoteAccount(data) : null, setup, walletTransfer };
}
const rpc = () => new RpcProvider({ nodeUrl: `${location.origin}/rpc` });
const balanceOf = async (provider, tokenAddress, address) => {
  const values = await provider.callContract({ contractAddress: tokenAddress, entrypoint: 'balance_of', calldata: [address] }, 'latest');
  return BigInt(values[0]) + (BigInt(values[1]) << 128n);
};
const poolCall = (provider, entrypoint, calldata = []) => provider.callContract({ contractAddress: POOL, entrypoint, calldata }, 'latest');
const poolContract = provider => new Contract({ abi: poolArtifact.abi, address: POOL, providerOrAccount: provider });
function privateTransfers(provider, account, viewingKey) {
  return createPrivateTransfers({ account,
    viewingKeyProvider: { getViewingKey: async () => BigInt(viewingKey) },
    provingProvider: new ProvingServiceProofProvider(`${location.origin}/prover`, CHAIN_ID,
      { requestTimeoutMs: 1_800_000, retry: { maxRetries: 0 } }),
    discoveryProvider: new ContractDiscoveryProvider(poolContract(provider)), poolContractAddress: POOL });
}
async function confirmed(provider, transactionHash) {
  const receipt = await provider.waitForTransaction(transactionHash, {
    retryInterval: 4000, successStates: ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'],
  });
  if (!receipt.isSuccess()) throw new Error(`Transaction ${transactionHash} failed on Sepolia.`);
  return receipt;
}
async function stableNoteBlock(provider, noteAccount, requireRegistration, atLeastBlock = 0) {
  const expectedKey = derivePublicKey(BigInt(noteAccount.viewingKey));
  for (let attempt = 0; attempt < 180; attempt++) {
    const block = await provider.getBlockNumber() - 12;
    if (block < atLeastBlock) {
      await new Promise(resolve => setTimeout(resolve, 10_000));
      continue;
    }
    try {
      const classHash = await provider.getClassHashAt(noteAccount.address, block);
      if (same(classHash, OZ_ACCOUNT_CLASS) && (!requireRegistration ||
          same((await provider.callContract({ contractAddress: POOL,
            entrypoint: 'get_public_key', calldata: [noteAccount.address] }, block))[0], expectedKey))) {
        return block;
      }
    } catch { /* The prover's historical block has not reached this account yet. */ }
    status(requireRegistration ? 'Waiting for the note account registration to reach the prover block.' :
      'Waiting for the note account to reach the prover block.');
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
  throw new Error('The note account did not reach the prover block in time. Keep the setup file and retry.');
}
async function submitSetupProof(provider, result, provingBlock) {
  const { call, proof } = result.callAndProof;
  if (!same(call.contractAddress, POOL) || call.entrypoint !== 'apply_actions' ||
      !proof.data || proof.proofFacts?.length !== 9 || !same(proof.proofFacts[4], provingBlock) ||
      provingBlock + 450 <= await provider.getBlockNumber()) {
    throw new Error('The note account registration proof is invalid or expired. Retry with the saved setup file.');
  }
  const response = await fetch(`${location.origin}/relay/submit`, { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ call, proof: { data: proof.data, proofFacts: proof.proofFacts } }),
    signal: AbortSignal.timeout(120_000) });
  const body = await response.json();
  if (!response.ok || !body.transactionHash) throw new Error(body.error || 'The relay rejected note account registration.');
  await confirmed(provider, body.transactionHash);
}
async function prepareNoteAccount(provider, fundingAccount, noteAccount) {
  const expectedKey = derivePublicKey(BigInt(noteAccount.viewingKey));
  let deployedClass = null;
  try { deployedClass = await provider.getClassHashAt(noteAccount.address, 'latest'); }
  catch { /* Counterfactual address has no contract yet. */ }
  if (deployedClass && !same(deployedClass, OZ_ACCOUNT_CLASS)) throw new Error('Unexpected contract at the note account address.');
  if (!deployedClass) {
    status('Creating the note account. Approve this one-time Sepolia gas transaction in your deposit wallet.');
    const result = await fundingAccount.deployContract({ classHash: OZ_ACCOUNT_CLASS,
      salt: noteAccount.publicKey, unique: false, constructorCalldata: [noteAccount.publicKey] });
    if (!same(result.contract_address, noteAccount.address)) throw new Error('The deployed note account address differs from the setup file.');
    await confirmed(provider, result.transaction_hash);
  }
  if (!same(await provider.getClassHashAt(noteAccount.address, 'latest'), OZ_ACCOUNT_CLASS)) {
    throw new Error('The note account was not deployed as expected.');
  }
  const account = new Account({ provider, address: noteAccount.address,
    signer: noteAccount.privateKey, cairoVersion: '1' });
  const transfers = privateTransfers(provider, account, noteAccount.viewingKey);
  const [registered] = await poolCall(provider, 'get_public_key', [noteAccount.address]);
  if (!same(registered, 0n) && !same(registered, expectedKey)) {
    throw new Error('A different viewing key is registered for this note account.');
  }
  if (same(registered, 0n)) {
    const block = await stableNoteBlock(provider, noteAccount, false);
    status('Registering the private note account. The VPS is generating a STARK proof.');
    const result = await transfers.build({ autoRegister: true,
      autoDiscover: { notes: 'refresh', channels: 'refresh' }, provingBlockId: block })
      .register().execute({ provingBlockId: block });
    await submitSetupProof(provider, result, block);
  }
  if (!same((await poolCall(provider, 'get_public_key', [noteAccount.address]))[0], expectedKey)) {
    throw new Error('The note account viewing key was not registered.');
  }
  return { transfers, provingBlock: await stableNoteBlock(provider, noteAccount, true) };
}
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
const refreshWallets = watchWalletChoices(el.walletChoice);
el.connectWallet.addEventListener('click', async () => {
  refreshWallets();
  if (el.connectWallet.disabled) return;
  el.connectWallet.disabled = true;
  el.connectWallet.textContent = 'Connecting…';
  el.connectStatus.classList.remove('error', 'success');
  el.connectStatus.textContent = currentWallet()?.id === el.walletChoice.value ?
    'Preparing a fresh note account…' : 'Waiting for wallet approval…';
  try {
    if (!el.walletChoice.value) throw new Error('Select an installed wallet extension.');
    const wallet = currentWallet()?.id === el.walletChoice.value ? currentWallet() :
      await connectWallet(el.walletChoice.value);
    el.connectWallet.textContent = 'Connected';
    el.connectStatus.textContent = 'Wallet approved. Creating a fresh note account…';
    state.recoveryDownloaded = false;
    el.recoveryConfirmed.checked = false;
    el.existingKeyHelp.classList.add('hidden');
    el.recovery.classList.remove('hidden');
    state.noteAccount = newNoteAccount();
    state.credentials = { address: wallet.address, viewingKey: state.noteAccount.viewingKey,
      walletTransfer: true };
    status('Wallet connected. Download and save the fresh note setup file before depositing.');
    el.connectStatus.textContent = 'Connected. Save the note setup file below before depositing.';
    el.address.textContent = wallet.address;
    el.accountDetails.classList.remove('hidden');
    el.connectWallet.textContent = 'Connected';
    el.connectStatus.classList.add('success');
    updateReviewButton(); void refreshBalance();
  } catch (error) {
    const message = error.message || 'Wallet connection failed.';
    el.connectStatus.textContent = message;
    el.connectStatus.classList.add('error');
    el.connectWallet.textContent = currentWallet() ? 'Try again' : 'Connect wallet';
    status(message, 'error');
  } finally { el.connectWallet.disabled = false; }
});
window.addEventListener('tornado-wallet-changed', () => {
  if (currentWallet()) return;
  if (state.credentials && !state.credentials.privateKey) state.credentials = null;
  state.noteAccount = null;
  state.recoveryDownloaded = false; el.recoveryConfirmed.checked = false;
  el.connectWallet.textContent = 'Connect wallet'; updateReviewButton();
  el.connectStatus.textContent = 'Wallet changed. Reconnect to make a deposit.';
  el.connectStatus.classList.remove('success'); el.connectStatus.classList.add('error');
  status('Wallet changed. Reconnect to make a deposit.', 'error');
});
el.saveRecovery.addEventListener('click', () => {
  if (!state.credentials || !state.noteAccount ||
      (!state.credentials.privateKey && !same(currentWallet()?.address, state.credentials.address))) return;
  downloadJson({ format: 'tornado-note-setup-v1', network: 'Starknet Sepolia', poolAddress: POOL,
    tokenAddress: token().address, tokenSymbol: token().symbol,
    depositorAddress: state.credentials.address,
    ...(state.credentials.walletTransfer ? { fundingMode: 'wallet-transfer' } :
      { depositorViewingKey: state.credentials.viewingKey }),
    recipientAddress: state.noteAccount.address, recipientAccountPrivateKey: state.noteAccount.privateKey,
    recipientViewingKey: state.noteAccount.viewingKey, publicKey: state.noteAccount.publicKey,
    accountClassHash: OZ_ACCOUNT_CLASS, signingMode: 'note', recovery: true },
  `tornado-note-setup-${state.noteAccount.address.slice(2, 12)}.json`);
  state.recoveryDownloaded = true; updateReviewButton();
});
el.recoveryConfirmed.addEventListener('change', updateReviewButton);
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
  state.noteAccount = null;
  state.recoveryDownloaded = false;
  el.recoveryConfirmed.checked = false;
  state.notePackage = null;
  el.download.classList.add('hidden');
  el.accountDetails.classList.add('hidden');
  busy(false);
  const file = el.file.files?.[0];
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error('The account file is too large.');
    const credentials = parseCredentials(JSON.parse(await file.text()));
    if (!credentials.privateKey) {
      if (!currentWallet() || !same(currentWallet().address, credentials.address)) {
        throw new Error('Connect the wallet matching this recovery file.');
      }
      if (!credentials.walletTransfer) {
        const key = derivePublicKey(BigInt(credentials.viewingKey));
        const [registered] = await poolCall(rpc(), 'get_public_key', [credentials.address]);
        if (!same(registered, 0n) && !same(registered, key)) {
          throw new Error('This viewing key does not match the key registered for the wallet.');
        }
      }
      if (credentials.tokenAddress && !credentials.setup) {
        el.token.value = credentials.tokenAddress;
        state.recoveryDownloaded = false;
        el.recoveryConfirmed.checked = false;
      } else {
        state.recoveryDownloaded = false;
        el.recoveryConfirmed.checked = false;
      }
      el.recovery.classList.remove('hidden');
    }
    state.credentials = credentials;
    state.noteAccount = credentials.noteAccount ?? newNoteAccount();
    if (credentials.setup) {
      if (credentials.tokenAddress) el.token.value = credentials.tokenAddress;
      state.recoveryDownloaded = true;
      el.recoveryConfirmed.checked = true;
    }
    el.recovery.classList.remove('hidden');
    el.uploadTitle.textContent = file.name;
    el.address.textContent = state.credentials.address;
    el.accountDetails.classList.remove('hidden');
    busy(false);
    renderPreview();
    await refreshBalance();
    status(credentials.setup ? 'Note setup file restored. Choose an amount.' :
      'Account loaded. Download and save the new note setup file before depositing.');
  } catch (error) { status(error.message || 'Could not read account file.', 'error'); }
});
el.token.addEventListener('change', () => {
  if (state.credentials) {
    state.recoveryDownloaded = false; el.recoveryConfirmed.checked = false;
    status('Token changed. Download an updated note setup file before depositing.');
  }
  renderPreview(); void refreshBalance();
});
el.amount.addEventListener('input', renderPreview);
el.form.addEventListener('submit', event => {
  event.preventDefault();
  try {
    if (el.reviewButton.disabled || !state.credentials || !state.noteAccount || !state.policy) {
      throw new Error('Connect your wallet and save the note setup file first.');
    }
    const { selected, gross, fee, net } = quote();
    el.reviewAddress.textContent = state.credentials.address;
    el.reviewGross.textContent = `${format(gross)} ${selected.symbol}`;
    el.reviewFee.textContent = `${format(fee)} ${selected.symbol}`;
    el.reviewNet.textContent = `${format(net)} ${selected.symbol}`;
    el.dialog.showModal();
  } catch (error) { status(error.message, 'error'); }
});

el.confirm.addEventListener('click', async () => {
  if (state.busy || !state.credentials || !state.noteAccount || !state.policy) return;
  el.dialog.close();
  busy(true);
  const credentials = state.credentials;
  const noteAccount = state.noteAccount;
  let submissionStarted = false;
  try {
    const { selected, gross, fee, net } = quote();
    const provider = rpc();
    const wallet = credentials.privateKey ? null : currentWallet();
    if (!state.recoveryDownloaded || !el.recoveryConfirmed.checked ||
        (!credentials.privateKey && (!wallet || !same(wallet.address, credentials.address)))) {
      throw new Error('Connect the matching wallet and save the note setup file first.');
    }
    const fundingAccount = wallet?.account ?? new Account({ provider, address: credentials.address,
      signer: credentials.privateKey, cairoVersion: '1' });
    status('Checking testnet account, token balance, and pool fee.');
    if (await provider.getChainId() !== CHAIN_ID || !same(await provider.getClassHashAt(POOL, 'latest'), POOL_CLASS)) {
      throw new Error('Unexpected Starknet network or pool.');
    }
    if (!same((await poolCall(provider, 'get_fee_amount'))[0], 0n) ||
        !same((await poolCall(provider, 'get_fee_collector'))[0], FEE_COLLECTOR) ||
        !same((await poolCall(provider, 'get_trusted_relayer'))[0], RELAYER)) {
      throw new Error('The pool deposit gate or fee policy changed. Deposit stopped.');
    }
    const alreadyFunded = credentials.walletTransfer ?
      await balanceOf(provider, selected.address, noteAccount.address) : 0n;
    const neededFromWallet = alreadyFunded < gross ? gross - alreadyFunded : 0n;
    if (await balanceOf(provider, selected.address, credentials.address) < neededFromWallet) {
      throw new Error(`The wallet needs ${format(neededFromWallet)} more ${selected.symbol} for this deposit.`);
    }
    const { transfers: noteTransfers } = await prepareNoteAccount(provider, fundingAccount, noteAccount);
    const account = credentials.walletTransfer ? new Account({ provider, address: noteAccount.address,
      signer: noteAccount.privateKey, cairoVersion: '1' }) : fundingAccount;
    if (await account.getSnip9Version() !== '2') {
      throw new Error('The deposit account needs outside execution v2.');
    }
    let fundingBlock = 0;
    if (credentials.walletTransfer) {
      const available = await balanceOf(provider, selected.address, noteAccount.address);
      if (available < gross) {
        const missing = gross - available;
        status(`Moving ${format(missing)} ${selected.symbol} from your wallet to the saved note account. Approve the transfer in your wallet.`);
        const funding = await fundingAccount.execute({ contractAddress: selected.address,
          entrypoint: 'transfer', calldata: [noteAccount.address, missing.toString(), '0'] });
        el.transactionLink.href = `https://sepolia.voyager.online/tx/${funding.transaction_hash}`;
        el.transactionLink.classList.remove('hidden');
        fundingBlock = (await confirmed(provider, funding.transaction_hash)).block_number;
      }
      if (await balanceOf(provider, selected.address, noteAccount.address) < gross) {
        throw new Error('The note account did not receive the deposit tokens. Keep its setup file and retry.');
      }
    }
    const provingBlock = await stableNoteBlock(provider, noteAccount, true, fundingBlock);
    const transfers = credentials.walletTransfer ? noteTransfers : privateTransfers(provider,
      wallet ? { address: wallet.address, signer: proofSigner(wallet) } : account, credentials.viewingKey);
    status(`Generating the private deposit proof on the eight core VPS at block ${provingBlock}. This can take a few minutes.`);
    const { call, proof } = (await transfers.build({ autoRegister: true, autoSetup: true,
      autoDiscover: { notes: 'refresh', channels: 'refresh' }, provingBlockId: provingBlock })
      .with(selected.address).deposit({ amount: gross }).withdraw({ amount: fee, recipient: FEE_COLLECTOR })
      .surplusTo(noteAccount.address, false).execute({ provingBlockId: provingBlock })).callAndProof;
    if (!same(call.contractAddress, POOL) || call.entrypoint !== 'apply_actions' ||
        !proof.data || proof.proofFacts?.length !== 9 || !same(proof.proofFacts[4], provingBlock)) {
      throw new Error('The prover returned an unexpected deposit proof.');
    }
    if (provingBlock + 450 <= await provider.getBlockNumber() + 10) throw new Error('Proof expired. Please try again.');
    const now = Math.floor(Date.now() / 1000);
    if (wallet && currentWallet()?.account !== wallet.account) throw new Error('Wallet changed during proof generation.');
    const signed = await account.getOutsideTransaction({ caller: RELAYER,
      execute_after: now - 60, execute_before: now + 900 },
    { contractAddress: selected.address, entrypoint: 'approve', calldata: [POOL, gross.toString(), '0'] }, '2');
    const signedApproval = { ...signed, signature: stark.signatureToHexArray(signed.signature) };
    status('Submitting the deposit and private 1% fee through the VPS relayer.');
    submissionStarted = true;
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
    const receipt = await confirmed(provider, result.transactionHash);
    const poolEvents = receipt.events.filter(event => same(event.from_address, POOL));
    const depositor = credentials.walletTransfer ? noteAccount.address : credentials.address;
    const depositEvent = poolEvents.find(event => same(event.keys[0], hash.getSelectorFromName('Deposit')) &&
      same(event.keys[1], depositor) && same(event.keys[2], selected.address) && same(event.data[0], gross));
    const feeEvent = poolEvents.find(event => same(event.keys[0], hash.getSelectorFromName('Withdrawal')) &&
      same(event.keys[1], FEE_COLLECTOR) && same(event.keys[2], selected.address) && same(event.data[3], fee));
    const created = poolEvents.find(event => same(event.keys[0], hash.getSelectorFromName('EncNoteCreated')));
    if (!depositEvent || !feeEvent || !created) throw new Error('Deposit settled, but its events need review. Use the transaction link.');
    status('Deposit confirmed. Finding the new private note.');
    let note;
    for (let attempt = 0; attempt < 12 && !note; attempt++) {
      const notes = (await noteTransfers.discoverNotes()).notes.get(BigInt(selected.address)) ?? [];
      note = notes.find(candidate => same(candidate.id, created.keys[1]));
      if (!note) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (!note || !same(note.amount, net) || note.open !== false ||
        !same(compute_note_id(BigInt(note.witness.channelKey), BigInt(selected.address), note.witness.nonce), note.id)) {
      throw new Error('Deposit succeeded, but the private note is not indexed yet. Keep the transaction link and retry note discovery.');
    }
    state.notePackage = { format: 'tornado-note-v1', network: 'Starknet Sepolia', poolAddress: POOL,
      tokenAddress: selected.address, tokenSymbol: selected.symbol, amountBaseUnits: net.toString(),
      noteId: hex(note.id), recipientAddress: noteAccount.address,
      recipientAccountPrivateKey: noteAccount.privateKey, recipientViewingKey: noteAccount.viewingKey,
      publicKey: noteAccount.publicKey, accountClassHash: OZ_ACCOUNT_CLASS, signingMode: 'note',
      witness: { channelKey: hex(note.witness.channelKey), nonce: Number(note.witness.nonce), r: hex(note.witness.r) },
      depositTransaction: result.transactionHash,
      ...(selected.symbol === 'TestBTC' ? { testBTCToken: selected.address, amountTestBTC: format(net) } : {}),
    };
    el.download.classList.remove('hidden');
    await refreshBalance();
    state.noteAccount = newNoteAccount();
    state.recoveryDownloaded = false;
    el.recoveryConfirmed.checked = false;
    status(`${format(net)} ${selected.symbol} is private. Download the note file. It alone authorizes a withdrawal on another device.`, 'success');
  } catch (error) {
    status(`${error.message || 'Deposit failed.'} ${submissionStarted ?
      'The relay may have accepted the deposit. Load the setup file on Withdraw and check its balance before retrying.' :
      'If tokens moved to the note account, keep the setup file and retry this deposit.'}`, 'error');
  }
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
