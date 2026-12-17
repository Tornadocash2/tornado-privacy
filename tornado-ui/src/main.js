import { Account, Contract, RpcProvider, constants, ec, hash } from 'starknet';
import { createPrivateTransfers, Open, ProvingServiceProofProvider } from '../../sdk/dist/index.js';
import { ContractDiscoveryProvider } from '../../sdk/dist/internal/contract-discovery.js';
import { compute_nullifier } from '../../sdk/dist/utils/hashes.js';
import { derivePublicKey, generateRandom } from '../../sdk/dist/utils/crypto.js';
import poolArtifact from '../../target/release/privacy_Privacy.contract_class.json';
import { TOKENS } from '../../tornado-relay/private-token-fee.mjs';
import { TEST_SWAP, TEST_SWAP_CLASS } from '../../tornado-relay/private-test-swap.mjs';
import { ETH, EKUBO_EXECUTOR, EKUBO_EXECUTOR_CLASS, EKUBO_ROUTER,
  EKUBO_ROUTER_CLASS, POOL_FEE, POOL_TICK_SPACING } from '../../tornado-relay/private-ekubo-swap.mjs';
import { watchWalletChoices, connectWallet, currentWallet, downloadJson, proofSigner } from './wallet.js';
import './style.css';

const POOL = '0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095';
const POOL_CLASS = '0x4b9ec2a4e47af4b9e9cd6f5ba8bcef86aeb4c648b52af08607bf8379ccfac43';
const OZ_ACCOUNT_CLASS = '0x5b4b537eaa2399e3aa99c4e2e0208ebd6c71bc1467938cd52c798c601e43564';
const TEST_BTC = '0x046c8595568ad2919e1c1df2acefa5dfa283042906997943cccd4b22f0499470';
const STRK = '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';
const UNIT = 10n ** 18n;
const CHAIN_ID = constants.StarknetChainId.SN_SEPOLIA;
const RPC_URL = `${location.origin}/rpc`;
const PROVER_URL = `${location.origin}/prover`;

// The public Sepolia RPC has a tight rate limit. Queue its requests in this tab.
const normalFetch = window.fetch.bind(window);
let previousRpc = Promise.resolve();
window.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(RPC_URL)) return normalFetch(input, init);
  const current = previousRpc.catch(() => {}).then(async () => {
    await new Promise(resolve => setTimeout(resolve, 850));
    return normalFetch(input, init);
  });
  previousRpc = current;
  return current;
};

const $ = id => document.getElementById(id);
const elements = {
  file: $('note-file'), find: $('find-note'), uploadTitle: $('upload-title'),
  uploadSubtitle: $('upload-subtitle'), noteDetails: $('note-details'),
  available: $('available-amount'), noteId: $('note-id'),
  notePickerWrap: $('note-picker-wrap'), notePicker: $('note-picker'),
  form: $('withdraw-form'), amount: $('amount'), maxAmount: $('max-amount'),
  recipient: $('recipient'), recipientLabel: $('recipient-label'), recipientHelp: $('recipient-help'),
  outputToken: $('output-token'), actionTitle: $('withdraw-action-title'), actionSubtitle: $('withdraw-action-subtitle'),
  amountLabel: $('withdraw-amount-label'), useMax: $('use-max'), reviewButton: $('review-button'),
  balanceLarge: $('balance-large'), remainingPreview: $('remaining-preview'),
  statusPanel: $('status-panel'), statusText: $('status-text'),
  txLink: $('transaction-link'), download: $('download-note'),
  downloadChange: $('download-change-note'), swapHelp: $('swap-help'),
  swapDialog: $('swap-dialog'), swapConfirm: $('swap-confirm-button'),
  swapReviewAmount: $('swap-review-amount'), swapReviewOutput: $('swap-review-output'),
  swapReviewFee: $('swap-review-fee'), swapReviewRemaining: $('swap-review-remaining'),
  swapReviewTitle: $('swap-review-title'), swapReviewOutputLabel: $('swap-review-output-label'),
  swapReviewFeeLabel: $('swap-review-fee-label'), swapReviewMinimumRow: $('swap-review-minimum-row'),
  swapReviewMinimum: $('swap-review-minimum'), swapReviewHelp: $('swap-review-help'),
  dialog: $('review-dialog'), reviewAmount: $('review-amount'),
  reviewRecipient: $('review-recipient'), reviewRemaining: $('review-remaining'),
  confirm: $('confirm-button'),
  tokenLabel: $('withdraw-token-label'), amountUnit: $('withdraw-amount-unit'),
  balanceUnit: $('withdraw-balance-unit'),
  remainingLabel: $('remaining-label'), swapOutputRow: $('swap-output-row'), swapOutputLabel: $('swap-output-label'),
  swapOutputPreview: $('swap-output-preview'),
  walletChoice: $('withdraw-wallet-choice'), connectWallet: $('withdraw-connect-wallet'),
  walletStatus: $('withdraw-wallet-status'),
  portableTools: $('portable-note-tools'), makePortable: $('make-note-portable'),
  portableFile: $('portable-recovery-file'),
};

const state = { package: null, notes: [], note: null, exportNote: null, exportChangeNote: null, busy: false, quote: null, portableTarget: null };
const same = (a, b) => a != null && b != null && BigInt(a) === BigInt(b);
const hex = value => `0x${BigInt(value).toString(16)}`;
const short = value => `${hex(value).slice(0, 10)}…${hex(value).slice(-8)}`;
const outputFee = amount => (amount + 99n) / 100n;
const tokenFor = pkg => TOKENS.find(item => same(item.address, pkg?.tokenAddress ?? pkg?.testBTCToken ?? TEST_BTC));
const format = value => {
  const whole = value / UNIT;
  const fractional = (value % UNIT).toString().padStart(18, '0').replace(/0+$/, '');
  return fractional ? `${whole}.${fractional}` : String(whole);
};
const parseAmount = text => {
  if (!/^(?:(?:0|[1-9]\d*)(?:\.\d{0,18})?|\.\d{1,18})$/.test(text.trim())) {
    throw new Error('Enter an amount such as 0.03 or .03, with at most 18 decimal places.');
  }
  const [whole, fractional = ''] = text.trim().split('.');
  const value = BigInt(whole || '0') * UNIT + BigInt(fractional.padEnd(18, '0') || '0');
  if (value <= 0n) throw new Error('Withdrawal amount must be greater than zero.');
  return value;
};
const validAddress = text => {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(text.trim())) throw new Error('Enter a Starknet address beginning with 0x.');
  const value = BigInt(text.trim());
  if (value <= 0n || value >= 2n ** 251n) throw new Error('The receiving Starknet address is out of range.');
  return hex(value);
};
const balanceOf = async (rpc, token, address) => {
  const result = await rpc.callContract({ contractAddress: token, entrypoint: 'balance_of', calldata: [address] }, 'latest');
  return BigInt(result[0]) + (BigInt(result[1]) << 128n);
};
const poolCall = (rpc, entrypoint, calldata = []) => rpc.callContract({ contractAddress: POOL, entrypoint, calldata }, 'latest');

function status(message, kind = '') {
  elements.statusPanel.classList.remove('hidden');
  elements.statusText.className = kind;
  elements.statusText.textContent = message;
}
function busy(value) {
  state.busy = value;
  elements.find.disabled = value || !state.package;
  elements.reviewButton.disabled = value || !state.note;
  elements.confirm.disabled = value;
  elements.outputToken.disabled = value || !state.note;
  elements.swapConfirm.disabled = value;
  elements.makePortable.disabled = value;
}
const marketSwapping = () => elements.outputToken.value === ETH && same(tokenFor(state.package)?.address, STRK);
const swapping = () => elements.outputToken.value === TEST_BTC || marketSwapping();
function renderAction() {
  const swap = swapping() && state.note && same(tokenFor(state.package)?.address, STRK);
  const market = marketSwapping();
  elements.actionTitle.textContent = swap ? 'Set private swap' : 'Set withdrawal';
  elements.actionSubtitle.textContent = swap ? `Choose how much STRK to turn into private ${market ? 'ETH' : 'TestBTC'}.` : 'Choose the amount and receiving wallet.';
  elements.amountLabel.textContent = swap ? 'STRK to swap' : 'Amount to withdraw';
  elements.recipientLabel.classList.toggle('hidden', swap);
  elements.recipient.classList.toggle('hidden', swap);
  elements.recipientHelp.classList.toggle('hidden', swap);
  elements.recipient.required = !swap;
  elements.swapHelp.classList.toggle('hidden', !swap);
  elements.swapOutputRow.classList.toggle('hidden', !swap);
  elements.remainingLabel.textContent = swap ? 'Private STRK change' : 'After withdrawal';
  elements.reviewButton.innerHTML = swap ? `Review ${market ? 'ETH' : 'TestBTC'} swap <span>→</span>` : 'Review withdrawal <span>→</span>';
  elements.swapOutputLabel.textContent = `Private ${market ? 'ETH' : 'TestBTC'} after fee`;
  elements.swapHelp.textContent = market
    ? 'Ekubo Sepolia liquidity sets this testnet rate. It may differ greatly from mainnet. Review the quoted ETH and minimum received; the pool takes 1% of the ETH output. The result stays private.'
    : 'Fixed test quote: 1 STRK becomes 1 mock TestBTC before the pool takes 1% of the output. TestBTC has no BTC value.';
  renderPreview();
}
function packageFor(note, prior, withdrawalTransaction = null, selected = tokenFor(prior)) {
  return {
    network: 'Starknet Sepolia', poolAddress: POOL,
    tokenAddress: selected.address, tokenSymbol: selected.symbol,
    amountBaseUnits: String(note.amount),
    ...(selected.symbol === 'TestBTC' ? { testBTCToken: selected.address, amountTestBTC: format(BigInt(note.amount)) } : {}),
    noteId: hex(note.id), recipientAddress: prior.recipientAddress,
    ...(prior.recipientAccountPrivateKey ? { recipientAccountPrivateKey: prior.recipientAccountPrivateKey,
      signingMode: prior.signingMode === 'note' ? 'note' : 'key' } : { signingMode: 'wallet' }),
    recipientViewingKey: prior.recipientViewingKey,
    witness: {
      channelKey: String(note.witness.channelKey),
      nonce: Number(note.witness.nonce),
      r: String(note.witness.r),
    },
    originalNoteId: prior.noteId,
    ...(withdrawalTransaction ? { withdrawalTransaction } : {}),
  };
}
function renderNote() {
  const note = state.note;
  elements.noteDetails.classList.toggle('hidden', !note);
  elements.portableTools.classList.toggle('hidden', !note || state.package?.signingMode !== 'wallet');
  renderWalletConnection();
  elements.reviewButton.disabled = state.busy || !note;
  const previousOutput = elements.outputToken.value;
  elements.outputToken.replaceChildren();
  if (!note) {
    elements.outputToken.add(new Option('Load a private note first', ''));
    elements.outputToken.disabled = true;
    renderAction();
    return;
  }
  const amount = BigInt(note.amount);
  const selected = tokenFor(state.package);
  elements.outputToken.add(new Option(`${selected.symbol} to a wallet`, selected.address));
  if (same(selected.address, STRK)) {
    elements.outputToken.add(new Option('ETH private swap via Ekubo Sepolia', ETH));
    elements.outputToken.add(new Option('TestBTC private swap (fixed test)', TEST_BTC));
  }
  elements.outputToken.value = [...elements.outputToken.options].some(option => option.value === previousOutput)
    ? previousOutput : selected.address;
  elements.outputToken.disabled = state.busy;
  elements.tokenLabel.textContent = selected.symbol;
  elements.amountUnit.textContent = selected.symbol;
  elements.balanceUnit.textContent = selected.symbol;
  elements.available.textContent = `${format(amount)} ${selected.symbol}`;
  elements.noteId.textContent = short(note.id);
  elements.balanceLarge.textContent = format(amount);
  elements.maxAmount.textContent = format(amount);
  renderAction();
}
function renderPreview() {
  if (!state.note) {
    elements.remainingPreview.textContent = '—';
    elements.swapOutputPreview.textContent = '—';
    return;
  }
  try {
    const amount = parseAmount(elements.amount.value);
    const available = BigInt(state.note.amount);
    elements.remainingPreview.textContent = amount <= available ? `${format(available - amount)} ${tokenFor(state.package).symbol}` : 'Exceeds balance';
    elements.swapOutputPreview.textContent = marketSwapping() && amount <= available
      ? (state.quote && BigInt(state.quote.amount) === amount ? `${format(BigInt(state.quote.expectedNet))} ETH estimated` : 'Review to load quote')
      : swapping() && amount <= available && outputFee(amount) < amount
        ? `${format(amount - outputFee(amount))} TestBTC` : '—';
  } catch { elements.remainingPreview.textContent = '—'; }
}
function offerDownload(pkg, message) {
  state.exportNote = pkg;
  elements.download.classList.remove('hidden');
  status(message, 'success');
}
function validatePackage(pkg) {
  if (!pkg || pkg.network !== 'Starknet Sepolia' || !same(pkg.poolAddress, POOL) ||
      !(pkg.tokenAddress || pkg.testBTCToken) ||
      !tokenFor(pkg) || !pkg.recipientAddress ||
      (!pkg.recipientAccountPrivateKey && pkg.signingMode !== 'wallet') || !pkg.recipientViewingKey) {
    throw new Error('This is not a supported Tornado Sepolia private note file.');
  }
  validAddress(pkg.recipientAddress);
  if (pkg.recipientAccountPrivateKey) BigInt(pkg.recipientAccountPrivateKey);
  BigInt(pkg.recipientViewingKey);
}
function validatePortableTarget(target, source, note) {
  const isHex = value => typeof value === 'string' && /^0x[0-9a-fA-F]+$/.test(value);
  if (!target || target.network !== 'Starknet Sepolia' || target.recovery !== true ||
      target.signingMode !== 'note' || target.noteId ||
      ![target.poolAddress, target.tokenAddress, target.sourceNoteId, target.recipientAddress,
        target.recipientAccountPrivateKey, target.recipientViewingKey, target.publicKey].every(isHex)) {
    throw new Error('Choose the portable recovery file downloaded for this note.');
  }
  try {
    if (!same(target.poolAddress, POOL) || !same(target.tokenAddress, tokenFor(source).address) ||
        !same(target.sourceNoteId, note.id) ||
        !same(ec.starkCurve.getStarkKey(target.recipientAccountPrivateKey), target.publicKey) ||
        !same(hash.calculateContractAddressFromHash(target.publicKey, OZ_ACCOUNT_CLASS,
          [target.publicKey], 0), target.recipientAddress) ||
        BigInt(target.recipientViewingKey) <= 0n) throw new Error();
  } catch {
    throw new Error('The recovery file does not match this note or its new account.');
  }
  return target;
}
function walletReady(pkg) {
  return pkg.signingMode !== 'wallet' ||
    (currentWallet() && same(currentWallet().address, pkg.recipientAddress));
}
function renderWalletConnection() {
  if (!state.note || state.package?.signingMode !== 'wallet') return;
  const wallet = currentWallet();
  const expected = hex(state.package.recipientAddress);
  const matching = wallet && same(wallet.address, state.package.recipientAddress);
  elements.walletStatus.textContent = matching
    ? `Wallet connected and matches this note: ${expected}. You can withdraw to a different receiving address below.`
    : wallet
      ? `Wrong account connected: ${hex(wallet.address)}. This note requires ${expected}. Switch accounts in Braavos, then reconnect.`
      : `Connect the Braavos account that created this note: ${expected}. You can send the withdrawal to a different address.`;
  elements.walletStatus.classList.toggle('error', Boolean(wallet && !matching));
  elements.connectWallet.textContent = matching ? 'Connected' : 'Connect wallet';
}
function requireWalletToSpend(pkg) {
  if (!walletReady(pkg)) {
    throw new Error(currentWallet()
      ? `The connected wallet ${short(currentWallet().address)} does not match this note’s account ${short(pkg.recipientAddress)}. Switch Braavos accounts and reconnect.`
      : 'This older note is tied to its original wallet. Connect that Braavos account above to withdraw.');
  }
}
function makeClient(pkg, requireSigner = true) {
  const rpc = new RpcProvider({ nodeUrl: RPC_URL });
  if (requireSigner) requireWalletToSpend(pkg);
  const wallet = pkg.signingMode === 'wallet' && walletReady(pkg) ? currentWallet() : null;
  const account = wallet?.account ?? (pkg.recipientAccountPrivateKey
    ? new Account({ provider: rpc, address: pkg.recipientAddress,
      signer: pkg.recipientAccountPrivateKey, cairoVersion: '1' })
    : { address: pkg.recipientAddress, signer: {
      async signTransaction() { throw new Error('Reconnect the wallet that created this note to approve spending.'); },
    } });
  const pool = new Contract({ abi: poolArtifact.abi, address: POOL, providerOrAccount: rpc });
  const transfers = createPrivateTransfers({
    account: wallet ? { address: wallet.address, signer: proofSigner(wallet) } : account,
    viewingKeyProvider: { getViewingKey: async () => BigInt(pkg.recipientViewingKey) },
    provingProvider: new ProvingServiceProofProvider(PROVER_URL, CHAIN_ID, {
      requestTimeoutMs: 1_800_000, retry: { maxRetries: 0 },
    }),
    discoveryProvider: new ContractDiscoveryProvider(pool),
    poolContractAddress: POOL,
  });
  return { rpc, account, transfers, wallet };
}
const refreshWallets = watchWalletChoices(elements.walletChoice);
elements.connectWallet.addEventListener('click', async () => {
  try {
    refreshWallets();
    if (!elements.walletChoice.value) throw new Error('Select an installed wallet extension.');
    const wallet = await connectWallet(elements.walletChoice.value);
    renderWalletConnection();
    if (state.package?.signingMode === 'wallet' && !same(wallet.address, state.package.recipientAddress)) {
      throw new Error(`Connected ${hex(wallet.address)}, but this note requires ${hex(state.package.recipientAddress)}. Switch Braavos accounts and reconnect.`);
    }
    status(state.note ? `Connected ${short(wallet.address)}. The private note is ready to spend.`
      : `Connected ${short(wallet.address)}. Load a private note or recovery file.`);
  } catch (error) { status(error.message || 'Wallet connection failed.', 'error'); }
});
window.addEventListener('tornado-wallet-changed', () => {
  renderWalletConnection();
  if (!currentWallet()) {
    if (state.package?.signingMode === 'wallet' && state.note) {
      status('Wallet disconnected. You can still view this balance; reconnect the matching wallet to spend it.');
    }
  }
});
async function discover(pkg, rpc, transfers) {
  const chain = await rpc.getChainId();
  if (chain !== CHAIN_ID || !same(await rpc.getClassHashAt(POOL, 'latest'), POOL_CLASS)) {
    throw new Error('The RPC is not connected to the expected Tornado Sepolia pool.');
  }
  const discovered = await transfers.discoverNotes();
  const tokenAddress = tokenFor(pkg).address;
  return discovered.notes.get(tokenAddress) ?? discovered.notes.get(BigInt(tokenAddress)) ?? [];
}

elements.file.addEventListener('change', async () => {
  state.package = null; state.note = null; state.notes = []; state.exportNote = null; state.exportChangeNote = null;
  state.portableTarget = null;
  elements.makePortable.textContent = 'Step 1: Download portable recovery file';
  elements.portableFile.value = '';
  elements.download.classList.add('hidden');
  elements.downloadChange.classList.add('hidden');
  elements.portableTools.classList.add('hidden');
  elements.notePickerWrap.classList.add('hidden');
  elements.noteDetails.classList.add('hidden');
  elements.reviewButton.disabled = true;
  const file = elements.file.files?.[0];
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error('The note file is too large.');
    const pkg = JSON.parse(await file.text());
    validatePackage(pkg);
    state.package = pkg;
    elements.uploadTitle.textContent = file.name;
    elements.uploadSubtitle.textContent = 'Loaded in this tab only';
    elements.find.disabled = false;
    status(pkg.signingMode === 'wallet'
      ? 'Note file loaded. Find its balance, then connect the original wallet to withdraw or make it portable.'
      : pkg.recovery && pkg.sourceNoteId && !pkg.noteId
        ? 'Portable setup file loaded. It can recover a completed transfer, but the first download alone does not move funds. Find available balance to check.'
        : 'Portable note loaded. Find its balance, then withdraw to any Starknet address.');
  } catch (error) { status(error.message || 'Could not read the note file.', 'error'); }
});

elements.find.addEventListener('click', async () => {
  if (!state.package || state.busy) return;
  busy(true);
  try {
    status(`Checking the pool and discovering unspent ${tokenFor(state.package).symbol} notes. This can take a minute.`);
    const { rpc, transfers } = makeClient(state.package, false);
    const notes = await discover(state.package, rpc, transfers);
    state.notes = notes.filter(note => BigInt(note.amount) > 0n && (note.open === false || note.open === true));
    if (!state.notes.length) {
      if (state.package.recovery && state.package.sourceNoteId && !state.package.noteId) {
        throw new Error('This setup recovery file has no funded note yet. Load your original Braavos note, find its balance, connect Braavos, then use “Resume with a saved portable recovery file” to finish Step 2.');
      }
      throw new Error(`No unspent private ${tokenFor(state.package).symbol} notes were found for this account.`);
    }
    elements.notePicker.replaceChildren();
    for (const note of state.notes) {
      const option = document.createElement('option');
      option.value = hex(note.id);
      option.textContent = `${format(BigInt(note.amount))} ${tokenFor(state.package).symbol} · ${short(note.id)}`;
      elements.notePicker.append(option);
    }
    const exact = state.notes.find(note => same(note.id, state.package.noteId));
    state.note = exact ?? (state.notes.length === 1 ? state.notes[0] : null);
    elements.notePickerWrap.classList.toggle('hidden', state.notes.length < 2);
    if (state.note) elements.notePicker.value = hex(state.note.id);
    renderNote();
    if (state.note && !exact) {
      offerDownload(packageFor(state.note, state.package), 'The uploaded note was spent. A newer unspent note was found. Download its updated note file before continuing.');
    } else {
      status(state.note ? (walletReady(state.package)
        ? 'Unspent note found. Choose the token to receive and enter an amount.'
        : 'Unspent note found. Reconnect the matching wallet above to spend it.')
        : 'Choose the note you want to spend.');
    }
  } catch (error) { status(error.message || 'Could not discover notes.', 'error'); }
  finally { busy(false); }
});

async function submitPortableProof(rpc, result, provingBlock) {
  const { call, proof } = result.callAndProof;
  if (!same(call.contractAddress, POOL) || call.entrypoint !== 'apply_actions' ||
      !proof.data || proof.proofFacts?.length !== 9 || !same(proof.proofFacts[4], provingBlock) ||
      provingBlock + 450 <= await rpc.getBlockNumber()) {
    throw new Error('The portable note proof is invalid or expired. Try again.');
  }
  const response = await fetch(`${location.origin}/relay/submit`, { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ call, proof: { data: proof.data, proofFacts: proof.proofFacts } }),
    signal: AbortSignal.timeout(120_000) });
  const body = await response.json();
  if (!response.ok || !body.transactionHash) throw new Error(body.error || 'The relay rejected the portable note proof.');
  elements.txLink.href = `https://sepolia.voyager.online/tx/${body.transactionHash}`;
  elements.txLink.classList.remove('hidden');
  const receipt = await rpc.waitForTransaction(body.transactionHash, {
    retryInterval: 4000, successStates: ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'],
  });
  if (!receipt.isSuccess()) throw new Error(`Transaction ${body.transactionHash} failed on Sepolia.`);
  return { transactionHash: body.transactionHash, receipt };
}

async function portableProvingBlock(rpc, target, requireRegistration) {
  const expectedKey = derivePublicKey(BigInt(target.recipientViewingKey));
  for (let attempt = 0; attempt < 180; attempt++) {
    const block = await rpc.getBlockNumber() - 12;
    try {
      const classHash = await rpc.getClassHashAt(target.recipientAddress, block);
      if (same(classHash, OZ_ACCOUNT_CLASS)) {
        if (!requireRegistration || same((await rpc.callContract({ contractAddress: POOL,
          entrypoint: 'get_public_key', calldata: [target.recipientAddress] }, block))[0], expectedKey)) {
          return block;
        }
      }
    } catch { /* The prover's historical block has not reached the new account yet. */ }
    status(requireRegistration
      ? 'Waiting for the new viewing key to reach the prover’s Sepolia block.'
      : 'Waiting for the new account to reach the prover’s Sepolia block.');
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
  throw new Error('Sepolia did not finalize the portable account in time. Keep the recovery file and retry.');
}

async function noteProvingBlock(rpc, pkg) {
  const creation = pkg.withdrawalTransaction ?? pkg.swapTransaction ?? pkg.depositTransaction;
  if (!creation) return (await rpc.getBlockNumber()) - 12;
  const receipt = await rpc.getTransactionReceipt(creation);
  const createdAt = Number(receipt.block_number);
  if (!Number.isSafeInteger(createdAt)) throw new Error('The note creation transaction is not final yet. Try again shortly.');
  for (let attempt = 0; attempt < 180; attempt++) {
    const block = (await rpc.getBlockNumber()) - 12;
    if (block >= createdAt) return block;
    status('Waiting for this new note to reach the prover’s Sepolia block.');
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
  throw new Error('Sepolia did not finalize this note in time. Try again later.');
}

elements.portableFile.addEventListener('change', async () => {
  try {
    if (!state.note || state.package?.signingMode !== 'wallet') {
      throw new Error('Load and find the original Braavos note first.');
    }
    const file = elements.portableFile.files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) throw new Error('The recovery file is too large.');
    const target = validatePortableTarget(JSON.parse(await file.text()), state.package, state.note);
    state.portableTarget = target;
    elements.makePortable.textContent = 'Step 2: Convert note with Braavos';
    status('Saved portable recovery file loaded. The note has not moved yet. Click Step 2 and approve the account creation and private transfer in Braavos.');
  } catch (error) { status(error.message || 'Could not load the portable recovery file.', 'error'); }
});

elements.makePortable.addEventListener('click', async () => {
  if (state.busy || !state.note || !state.package || state.package.signingMode !== 'wallet') return;
  try {
    requireWalletToSpend(state.package);
    const source = state.package;
    const note = state.note;
    const selected = tokenFor(source);
    if (!state.portableTarget || !same(state.portableTarget.sourceNoteId, note.id)) {
      // The private key stays in this browser and in the downloaded recovery file.
      const privateKey = hex(generateRandom());
      const viewingKey = hex(generateRandom());
      const publicKey = ec.starkCurve.getStarkKey(privateKey);
      const address = hash.calculateContractAddressFromHash(publicKey, OZ_ACCOUNT_CLASS, [publicKey], 0);
      const target = { network: 'Starknet Sepolia', poolAddress: POOL,
        tokenAddress: selected.address, tokenSymbol: selected.symbol,
        recipientAddress: address, recipientAccountPrivateKey: privateKey,
        recipientViewingKey: viewingKey, signingMode: 'note', recovery: true,
        sourceNoteId: hex(note.id), publicKey };
      state.portableTarget = target;
      downloadJson(target, `tornado-portable-recovery-${hex(note.id).slice(2, 12)}.json`);
      elements.makePortable.textContent = 'Step 2: Convert note with Braavos';
      status('Step 1 complete: recovery file downloaded. The note has NOT moved yet. Save the file, then click Step 2 and approve the conversion in Braavos.');
      return;
    }
    const target = state.portableTarget;
    const wallet = currentWallet();
    if (!wallet || !same(wallet.address, source.recipientAddress)) throw new Error('Reconnect the wallet that created this note.');
    busy(true);
    const rpc = new RpcProvider({ nodeUrl: RPC_URL });
    if (await rpc.getChainId() !== CHAIN_ID || !same(await rpc.getClassHashAt(POOL, 'latest'), POOL_CLASS) ||
        !same(target.sourceNoteId, note.id)) throw new Error('The pool, network, or selected note changed.');
    if (!same((await poolCall(rpc, 'nullifier_exists', [String(compute_nullifier(
      BigInt(note.witness.channelKey), BigInt(selected.address), note.witness.nonce,
      BigInt(source.recipientViewingKey)))]))[0], 0n)) {
      throw new Error('The original note has already been spent. Find available balance again.');
    }
    let deployedClass = null;
    try { deployedClass = await rpc.getClassHashAt(target.recipientAddress, 'latest'); }
    catch { /* Counterfactual address has no contract yet. */ }
    if (deployedClass && !same(deployedClass, OZ_ACCOUNT_CLASS)) throw new Error('Unexpected contract at portable account address.');
    if (!deployedClass) {
      status('Creating the private note account. Approve this one-time Sepolia transaction in your wallet.');
      const result = await wallet.account.deployContract({ classHash: OZ_ACCOUNT_CLASS,
        salt: target.publicKey, unique: false, constructorCalldata: [target.publicKey] });
      if (!same(result.contract_address, target.recipientAddress)) throw new Error('The deployed account address differs from the recovery file.');
    }
    if (!same(await rpc.getClassHashAt(target.recipientAddress, 'latest'), OZ_ACCOUNT_CLASS)) {
      throw new Error('The portable account was not deployed as expected.');
    }
    const registered = (await poolCall(rpc, 'get_public_key', [target.recipientAddress]))[0];
    if (same(registered, 0n)) {
      status('Registering the portable account with the private pool. The VPS is generating its proof.');
      const { transfers } = makeClient(target);
      const block = await portableProvingBlock(rpc, target, false);
      const proof = await transfers.build({ autoRegister: true,
        autoDiscover: { notes: 'refresh', channels: 'refresh' }, provingBlockId: block })
        .register().execute({ provingBlockId: block });
      await submitPortableProof(rpc, proof, block);
    } else if (!same(registered, derivePublicKey(BigInt(target.recipientViewingKey)))) {
      throw new Error('The portable account has a different viewing key. Keep the recovery file and stop.');
    }
    if (!same((await poolCall(rpc, 'get_public_key', [target.recipientAddress]))[0],
      derivePublicKey(BigInt(target.recipientViewingKey)))) {
      throw new Error('The portable viewing key was not registered.');
    }
    if (!currentWallet() || currentWallet().account !== wallet.account) throw new Error('The original wallet disconnected. Reconnect it and retry.');
    status('Moving the private balance to the portable note. Approve the private proof in your wallet.');
    const { transfers: sourceTransfers } = makeClient(source);
    const block = await portableProvingBlock(rpc, target, true);
    const proof = await sourceTransfers.build({ autoSetup: true,
      autoDiscover: { notes: 'refresh', channels: 'refresh' }, provingBlockId: block })
      .with(selected.address).inputs(note)
      .transfer({ recipient: target.recipientAddress, amount: BigInt(note.amount) })
      .execute({ provingBlockId: block });
    const { transactionHash, receipt } = await submitPortableProof(rpc, proof, block);
    elements.txLink.href = `https://sepolia.voyager.online/tx/${transactionHash}`;
    elements.txLink.classList.remove('hidden');
    const events = receipt.events.filter(event => same(event.from_address, POOL));
    const created = events.find(event => same(event.keys[0], hash.getSelectorFromName('EncNoteCreated')));
    if (!created) throw new Error('Transfer settled, but its note event needs review. Use the portable recovery file to find the note.');
    status('Private transfer confirmed. Finding the portable note.');
    const { transfers: targetTransfers } = makeClient(target);
    let newNote;
    for (let i = 0; i < 12 && !newNote; i++) {
      const notes = await discover(target, rpc, targetTransfers);
      newNote = notes.find(item => same(item.id, created.keys[1]));
      if (!newNote) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (!newNote || !same(newNote.amount, note.amount)) {
      throw new Error('Transfer succeeded, but note indexing is delayed. Load the portable recovery file and find its balance.');
    }
    const portableNote = packageFor(newNote, target, transactionHash);
    portableNote.signingMode = 'note';
    state.package = portableNote;
    state.notes = [newNote]; state.note = newNote; state.portableTarget = null;
    elements.notePicker.replaceChildren(new Option(`${format(BigInt(newNote.amount))} ${selected.symbol} · ${short(newNote.id)}`, hex(newNote.id)));
    elements.notePickerWrap.classList.add('hidden');
    renderNote();
    offerDownload(portableNote, `Portable ${selected.symbol} note is ready. Download the new note file. It can authorize withdrawals from any device without Braavos.`);
  } catch (error) { status(error.message || 'Could not make the note portable.', 'error'); }
  finally { busy(false); }
});

elements.notePicker.addEventListener('change', () => {
  state.portableTarget = null;
  elements.makePortable.textContent = 'Step 1: Download portable recovery file';
  elements.portableFile.value = '';
  state.note = state.notes.find(note => same(note.id, elements.notePicker.value)) ?? null;
  renderNote();
  if (state.note && !same(state.note.id, state.package.noteId)) {
    offerDownload(packageFor(state.note, state.package), 'Selected note differs from the uploaded file. Download an updated note file before continuing.');
  }
});
elements.amount.addEventListener('input', () => { state.quote = null; renderPreview(); });
elements.outputToken.addEventListener('change', () => { state.quote = null; renderAction(); });
elements.useMax.addEventListener('click', () => {
  if (!state.note) return;
  elements.amount.value = format(BigInt(state.note.amount));
  renderPreview();
});

elements.form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    if (!state.note || !state.package) throw new Error('Load an unspent note first.');
    requireWalletToSpend(state.package);
    const amount = parseAmount(elements.amount.value);
    if (amount > BigInt(state.note.amount)) throw new Error('Amount exceeds the private note balance.');
    if (swapping()) { await showSwapReview(amount); return; }
    const recipient = validAddress(elements.recipient.value);
    elements.reviewAmount.textContent = `${format(amount)} ${tokenFor(state.package).symbol}`;
    elements.reviewRecipient.textContent = recipient;
    elements.reviewRemaining.textContent = `${format(BigInt(state.note.amount) - amount)} ${tokenFor(state.package).symbol}`;
    elements.dialog.showModal();
  } catch (error) {
    status(error.message, 'error');
    if (state.package?.signingMode === 'wallet' && !walletReady(state.package)) {
      elements.portableTools.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
});

async function showSwapReview(amount) {
  if (!state.note || !state.package || !same(tokenFor(state.package)?.address, STRK)) {
    throw new Error('Load an unspent STRK note first.');
  }
  const market = marketSwapping();
  let fee;
  let expected;
  if (market) {
    busy(true);
    try {
      status('Simulating the STRK to ETH swap against Ekubo Sepolia liquidity.');
      const response = await fetch(`${location.origin}/relay/quote-ekubo`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: amount.toString() }), signal: AbortSignal.timeout(90_000) });
      const quote = await response.json();
      if (!response.ok || !same(quote.amount, amount) || !same(quote.executor, EKUBO_EXECUTOR) ||
          !same(quote.router, EKUBO_ROUTER)) throw new Error(quote.error || 'Could not quote this Sepolia swap.');
      state.quote = quote;
      fee = BigInt(quote.expectedFee);
      expected = BigInt(quote.expectedNet);
    } finally { busy(false); }
    if (expected <= 0n || BigInt(state.quote.minimumNet) <= 0n) throw new Error('Ekubo quote has no usable ETH output.');
  } else {
    fee = outputFee(amount);
    if (fee >= amount) throw new Error('Choose a larger amount so the TestBTC output is positive after the fee.');
    expected = amount - fee;
  }
  elements.swapReviewTitle.textContent = `STRK to ${market ? 'ETH' : 'TestBTC'}`;
  elements.swapReviewOutputLabel.textContent = `Private ${market ? 'ETH' : 'TestBTC'} after fee`;
  elements.swapReviewFeeLabel.textContent = `Pool fee (1% ${market ? 'ETH' : 'TestBTC'})`;
  elements.swapReviewMinimumRow.classList.toggle('hidden', !market);
  elements.swapReviewHelp.textContent = market
    ? 'This quote uses current Ekubo Sepolia test liquidity, which may differ greatly from mainnet. Execution rechecks the minimum ETH received. Save both new note files.'
    : 'Fixed 1:1 test quote. TestBTC has no BTC value. Save both new note files.';
  elements.swapReviewAmount.textContent = `${format(amount)} STRK`;
  elements.swapReviewOutput.textContent = `${format(expected)} ${market ? 'ETH' : 'TestBTC'} estimated`;
  elements.swapReviewFee.textContent = `${format(fee)} ${market ? 'ETH' : 'TestBTC'}`;
  if (market) elements.swapReviewMinimum.textContent = `${format(BigInt(state.quote.minimumNet))} ETH`;
  elements.swapReviewRemaining.textContent = `${format(BigInt(state.note.amount) - amount)} STRK`;
  renderPreview();
  elements.swapDialog.showModal();
}

elements.swapConfirm.addEventListener('click', async () => {
  if (marketSwapping()) { await submitEkuboSwap(); return; }
  if (state.busy || !state.note || !state.package) return;
  const pkg = state.package;
  const note = state.note;
  const amount = parseAmount(elements.amount.value);
  const remainder = BigInt(note.amount) - amount;
  const fee = outputFee(amount);
  elements.swapDialog.close();
  busy(true);
  try {
    if (!same(tokenFor(pkg)?.address, STRK) || amount > BigInt(note.amount) || fee >= amount) {
      throw new Error('The selected STRK note or swap amount changed.');
    }
    const { rpc, transfers } = makeClient(pkg);
    status('Checking the STRK note, swap contract, pool fee, and TestBTC liquidity.');
    if (await rpc.getChainId() !== CHAIN_ID || !same(await rpc.getClassHashAt(POOL, 'latest'), POOL_CLASS) ||
        !same(await rpc.getClassHashAt(TEST_SWAP, 'latest'), TEST_SWAP_CLASS)) {
      throw new Error('Unexpected Starknet chain, pool, or test swap contract.');
    }
    const nullifier = compute_nullifier(BigInt(note.witness.channelKey), BigInt(STRK), note.witness.nonce, BigInt(pkg.recipientViewingKey));
    if (!same((await poolCall(rpc, 'nullifier_exists', [String(nullifier)]))[0], 0n)) {
      throw new Error('This private note has already been spent. Find available balance again.');
    }
    if (!same((await poolCall(rpc, 'get_fee_amount'))[0], 0n)) throw new Error('The pool fee changed.');
    if ((await balanceOf(rpc, STRK, POOL)) < amount) throw new Error('Pool STRK balance is too low.');
    if ((await balanceOf(rpc, TEST_BTC, TEST_SWAP)) < amount) throw new Error('Test swap has insufficient TestBTC liquidity.');
    const provingBlock = await noteProvingBlock(rpc, pkg);
    status(`Generating the STARK proof on the eight core VPS at block ${provingBlock}. This can take a few minutes.`);
    const { call, proof } = (await transfers.build({
      autoSetup: true, autoDiscover: { notes: 'refresh', channels: 'refresh' }, provingBlockId: provingBlock,
    }).with(STRK, t => t.inputs(note).withdraw({ recipient: TEST_SWAP, amount }))
      .surplusTo(pkg.recipientAddress, false)
      .with(TEST_BTC, t => t.transfer({ recipient: pkg.recipientAddress, amount: Open }))
      .invoke(({ openNotes, withdrawals }) => {
        if (openNotes.length !== 1 || withdrawals.length !== 1 ||
            !same(openNotes[0].token, TEST_BTC) || !same(withdrawals[0].recipient, TEST_SWAP) ||
            !same(withdrawals[0].token, STRK) || BigInt(withdrawals[0].amount) !== amount) {
          throw new Error('The proof builder produced an unexpected test swap route.');
        }
        return { contractAddress: TEST_SWAP, calldata: [amount, openNotes[0].noteId] };
      }).execute({ provingBlockId: provingBlock })).callAndProof;
    if (!same(call.contractAddress, POOL) || call.entrypoint !== 'apply_actions' || !proof.data ||
        proof.proofFacts?.length !== 9 || !same(proof.proofFacts[4], provingBlock)) {
      throw new Error('The prover returned an unexpected swap proof.');
    }
    if (provingBlock + 450 <= await rpc.getBlockNumber()) throw new Error('Proof expired. Please try again.');
    if (pkg.signingMode === 'wallet' && (!currentWallet() || !same(currentWallet().address, pkg.recipientAddress))) {
      throw new Error('Wallet changed during proof generation.');
    }
    status('Submitting the private test swap to Starknet Sepolia.');
    const response = await fetch(`${location.origin}/relay/submit-test-swap`, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ call, proof: { data: proof.data, proofFacts: proof.proofFacts } }),
      signal: AbortSignal.timeout(120_000) });
    const result = await response.json();
    if (!response.ok || !result.transactionHash) throw new Error(result.error || 'Relayer rejected the test swap.');
    const txHash = result.transactionHash;
    elements.txLink.href = `https://sepolia.voyager.online/tx/${txHash}`;
    elements.txLink.classList.remove('hidden');
    status('Test swap submitted. Waiting for Sepolia confirmation.');
    const receipt = await rpc.waitForTransaction(txHash, { retryInterval: 4000,
      successStates: ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'] });
    if (!receipt.isSuccess()) throw new Error('The test swap did not succeed. Check its explorer page.');
    const events = receipt.events.filter(event => same(event.from_address, POOL));
    const output = events.find(event => same(event.keys[0], hash.getSelectorFromName('OpenNoteDeposited')) &&
      same(event.keys[1], TEST_SWAP) && same(event.keys[2], TEST_BTC) && same(event.data[0], amount - fee));
    const spent = events.find(event => same(event.keys[0], hash.getSelectorFromName('NoteUsed')) && same(event.keys[1], nullifier));
    const changeCreated = events.find(event => same(event.keys[0], hash.getSelectorFromName('EncNoteCreated')));
    if (!output || !spent || (remainder > 0n && !changeCreated)) {
      throw new Error('The swap settled, but its note events need review. Save the transaction link and recovery file.');
    }
    const outputPkg = { ...pkg, tokenAddress: TEST_BTC, tokenSymbol: 'TestBTC',
      testBTCToken: TEST_BTC, amountBaseUnits: String(amount - fee), amountTestBTC: format(amount - fee),
      noteId: hex(output.keys[3]), swapTransaction: txHash };
    delete outputPkg.witness;
    let outputNote;
    let changeNote;
    status('Swap confirmed. Discovering the new private TestBTC and STRK notes.');
    for (let i = 0; i < 12 && (!outputNote || (remainder > 0n && !changeNote)); i++) {
      const btcNotes = await discover(outputPkg, rpc, transfers);
      outputNote = btcNotes.find(item => same(item.id, output.keys[3]));
      if (remainder > 0n) {
        const strkNotes = await discover(pkg, rpc, transfers);
        changeNote = strkNotes.find(item => same(item.id, changeCreated.keys[1]));
      }
      if (!outputNote || (remainder > 0n && !changeNote)) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (outputNote && same(outputNote.amount, amount - fee) && outputNote.open === true) {
      state.exportNote = packageFor(outputNote, pkg, txHash, TOKENS.find(item => same(item.address, TEST_BTC)));
      state.package = state.exportNote;
      state.note = outputNote;
      renderNote();
    } else {
      state.exportNote = outputPkg;
      state.note = null;
      renderNote();
    }
    elements.download.classList.remove('hidden');
    if (remainder > 0n) {
      state.exportChangeNote = changeNote && same(changeNote.amount, remainder) && changeNote.open === false
        ? packageFor(changeNote, pkg, txHash) : { ...pkg, swapTransaction: txHash };
      elements.downloadChange.classList.remove('hidden');
    }
    status(`Swap confirmed: ${format(amount - fee)} mock TestBTC is private. Download the TestBTC note${remainder > 0n ? ' and STRK change note' : ''} now.`, 'success');
  } catch (error) { status(error.message || 'Test swap failed.', 'error'); }
  finally { busy(false); }
});

async function submitEkuboSwap() {
  if (state.busy || !state.note || !state.package || !state.quote) return;
  const pkg = state.package;
  const note = state.note;
  const quote = state.quote;
  const amount = parseAmount(elements.amount.value);
  const remainder = BigInt(note.amount) - amount;
  const minimum = BigInt(quote.minimumGross);
  elements.swapDialog.close();
  busy(true);
  try {
    if (!same(tokenFor(pkg)?.address, STRK) || !same(quote.amount, amount) ||
        amount > BigInt(note.amount) || minimum <= 0n) {
      throw new Error('The selected STRK note, swap amount, or quote changed. Review the swap again.');
    }
    const { rpc, transfers } = makeClient(pkg);
    status('Checking the private STRK note, Ekubo executor, and pool fee.');
    if (await rpc.getChainId() !== CHAIN_ID || !same(await rpc.getClassHashAt(POOL, 'latest'), POOL_CLASS) ||
        !same(await rpc.getClassHashAt(EKUBO_EXECUTOR, 'latest'), EKUBO_EXECUTOR_CLASS) ||
        !same(await rpc.getClassHashAt(EKUBO_ROUTER, 'latest'), EKUBO_ROUTER_CLASS)) {
      throw new Error('Unexpected Starknet chain, pool, or Ekubo swap contract.');
    }
    const nullifier = compute_nullifier(BigInt(note.witness.channelKey), BigInt(STRK),
      note.witness.nonce, BigInt(pkg.recipientViewingKey));
    if (!same((await poolCall(rpc, 'nullifier_exists', [String(nullifier)]))[0], 0n)) {
      throw new Error('This private note has already been spent. Find available balance again.');
    }
    if (!same((await poolCall(rpc, 'get_fee_amount'))[0], 0n)) throw new Error('The pool fee changed.');
    if ((await balanceOf(rpc, STRK, POOL)) < amount) throw new Error('Pool STRK balance is too low.');
    const provingBlock = await noteProvingBlock(rpc, pkg);
    let outputNoteId;
    status(`Generating the STARK proof on the eight core VPS at block ${provingBlock}. This can take a few minutes.`);
    const { call, proof } = (await transfers.build({
      autoSetup: true, autoDiscover: { notes: 'refresh', channels: 'refresh' }, provingBlockId: provingBlock,
    }).with(STRK, t => t.inputs(note).withdraw({ recipient: EKUBO_EXECUTOR, amount }))
      .surplusTo(pkg.recipientAddress, false)
      .with(ETH, t => t.transfer({ recipient: pkg.recipientAddress, amount: Open }))
      .invoke(({ openNotes, withdrawals }) => {
        if (openNotes.length !== 1 || withdrawals.length !== 1 ||
            !same(openNotes[0].token, ETH) || !same(withdrawals[0].recipient, EKUBO_EXECUTOR) ||
            !same(withdrawals[0].token, STRK) || BigInt(withdrawals[0].amount) !== amount) {
          throw new Error('The proof builder produced an unexpected Ekubo swap route.');
        }
        outputNoteId = openNotes[0].noteId;
        return { contractAddress: EKUBO_EXECUTOR, calldata: [
          EKUBO_ROUTER, STRK, amount, 0n, STRK, ETH, BigInt(POOL_FEE),
          BigInt(POOL_TICK_SPACING), 0n, minimum, 0n, 0n, outputNoteId,
        ] };
      }).execute({ provingBlockId: provingBlock })).callAndProof;
    if (!same(call.contractAddress, POOL) || call.entrypoint !== 'apply_actions' || !proof.data ||
        proof.proofFacts?.length !== 9 || !same(proof.proofFacts[4], provingBlock)) {
      throw new Error('The prover returned an unexpected swap proof.');
    }
    if (provingBlock + 450 <= await rpc.getBlockNumber()) throw new Error('Proof expired. Review a fresh quote and try again.');
    if (pkg.signingMode === 'wallet' && (!currentWallet() || !same(currentWallet().address, pkg.recipientAddress))) {
      throw new Error('Wallet changed during proof generation.');
    }
    status('Submitting the private Ekubo swap to Starknet Sepolia.');
    const response = await fetch(`${location.origin}/relay/submit-ekubo-swap`, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ call, proof: { data: proof.data, proofFacts: proof.proofFacts } }),
      signal: AbortSignal.timeout(120_000) });
    const result = await response.json();
    if (!response.ok || !result.transactionHash) throw new Error(result.error || 'Relayer rejected the Ekubo swap.');
    const txHash = result.transactionHash;
    elements.txLink.href = `https://sepolia.voyager.online/tx/${txHash}`;
    elements.txLink.classList.remove('hidden');
    status('Ekubo swap submitted. Waiting for Sepolia confirmation.');
    const receipt = await rpc.waitForTransaction(txHash, { retryInterval: 4000,
      successStates: ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'] });
    if (!receipt.isSuccess()) throw new Error('The Ekubo swap did not succeed. Check its explorer page.');
    const events = receipt.events.filter(event => same(event.from_address, POOL));
    const output = events.find(event => same(event.keys[0], hash.getSelectorFromName('OpenNoteDeposited')) &&
      same(event.keys[1], EKUBO_EXECUTOR) && same(event.keys[2], ETH) && same(event.keys[3], outputNoteId));
    const spent = events.find(event => same(event.keys[0], hash.getSelectorFromName('NoteUsed')) &&
      same(event.keys[1], nullifier));
    const changeCreated = events.find(event => same(event.keys[0], hash.getSelectorFromName('EncNoteCreated')));
    const outputAmount = output ? BigInt(output.data[0]) : 0n;
    if (!output || !spent || outputAmount < BigInt(quote.minimumNet) || (remainder > 0n && !changeCreated)) {
      throw new Error('The swap settled, but its private note events need review. Save the transaction link and recovery file.');
    }
    const outputPkg = { ...pkg, tokenAddress: ETH, tokenSymbol: 'ETH',
      amountBaseUnits: outputAmount.toString(), noteId: hex(output.keys[3]), swapTransaction: txHash };
    delete outputPkg.witness;
    let outputNote;
    let changeNote;
    status('Swap confirmed. Discovering the new private ETH and STRK notes.');
    for (let i = 0; i < 12 && (!outputNote || (remainder > 0n && !changeNote)); i++) {
      const ethNotes = await discover(outputPkg, rpc, transfers);
      outputNote = ethNotes.find(item => same(item.id, output.keys[3]));
      if (remainder > 0n) {
        const strkNotes = await discover(pkg, rpc, transfers);
        changeNote = strkNotes.find(item => same(item.id, changeCreated.keys[1]));
      }
      if (!outputNote || (remainder > 0n && !changeNote)) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (outputNote && same(outputNote.amount, outputAmount) && outputNote.open === true) {
      state.exportNote = packageFor(outputNote, pkg, txHash, TOKENS.find(item => same(item.address, ETH)));
      state.package = state.exportNote;
      state.note = outputNote;
      renderNote();
    } else {
      state.exportNote = outputPkg;
      state.note = null;
      renderNote();
    }
    elements.download.classList.remove('hidden');
    if (remainder > 0n) {
      state.exportChangeNote = changeNote && same(changeNote.amount, remainder) && changeNote.open === false
        ? packageFor(changeNote, pkg, txHash) : { ...pkg, swapTransaction: txHash };
      elements.downloadChange.classList.remove('hidden');
    }
    state.quote = null;
    status(`Ekubo swap confirmed: ${format(outputAmount)} ETH is private after the pool fee. Download the ETH note${remainder > 0n ? ' and STRK change note' : ''} now.`, 'success');
  } catch (error) { status(error.message || 'Ekubo swap failed.', 'error'); }
  finally { busy(false); }
}

elements.confirm.addEventListener('click', async () => {
  if (state.busy || !state.note || !state.package) return;
  const pkg = state.package;
  const selected = tokenFor(pkg);
  const note = state.note;
  const amount = parseAmount(elements.amount.value);
  const recipient = validAddress(elements.recipient.value);
  const remainder = BigInt(note.amount) - amount;
  elements.dialog.close();
  busy(true);
  try {
    const { rpc, transfers } = makeClient(pkg);
    status('Checking the note, pool fee, and testnet balances.');
    if (await rpc.getChainId() !== CHAIN_ID || !same(await rpc.getClassHashAt(POOL, 'latest'), POOL_CLASS)) {
      throw new Error('Unexpected Starknet chain or pool contract.');
    }
    const nullifier = compute_nullifier(BigInt(note.witness.channelKey), BigInt(selected.address), note.witness.nonce, BigInt(pkg.recipientViewingKey));
    const spent = (await poolCall(rpc, 'nullifier_exists', [String(nullifier)]))[0];
    const fee = (await poolCall(rpc, 'get_fee_amount'))[0];
    if (!same(spent, 0n)) throw new Error('This private note has already been spent. Find available balance again.');
    if (!same(fee, 0n)) throw new Error('The pool fee changed. Withdrawal stopped before proof generation.');
    if ((await balanceOf(rpc, selected.address, POOL)) < BigInt(note.amount)) throw new Error(`Pool ${selected.symbol} balance is too low.`);
    const destinationBefore = await balanceOf(rpc, selected.address, recipient);
    const provingBlock = await noteProvingBlock(rpc, pkg);
    status(`Generating the STARK proof on the eight core VPS at block ${provingBlock}. This can take a few minutes.`);
    const { call, proof } = (await transfers.build({
      autoSetup: true,
      autoDiscover: { notes: 'refresh', channels: 'refresh' },
      provingBlockId: provingBlock,
    }).with(selected.address).inputs(note).withdraw({ amount, recipient })
      .surplusTo(pkg.recipientAddress, false)
      .execute({ provingBlockId: provingBlock })).callAndProof;
    if (!same(call.contractAddress, POOL) || call.entrypoint !== 'apply_actions' ||
        !proof.data || proof.proofFacts?.length !== 9 || !same(proof.proofFacts[4], provingBlock)) {
      throw new Error('The prover returned an unexpected withdrawal proof.');
    }
    if (provingBlock + 450 <= await rpc.getBlockNumber()) throw new Error('Proof expired. Please try again.');
    status('Submitting withdrawal to Starknet Sepolia.');
    if (pkg.signingMode === 'wallet' && (!currentWallet() || !same(currentWallet().address, pkg.recipientAddress))) {
      throw new Error('Wallet changed during proof generation.');
    }
    const response = await fetch(`${location.origin}/relay/submit`, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ call, proof: { data: proof.data, proofFacts: proof.proofFacts } }),
      signal: AbortSignal.timeout(120_000) });
    const result = await response.json();
    if (!response.ok || !result.transactionHash) throw new Error(`Relayer rejected the withdrawal: ${String(result.error).slice(-400)}`);
    const tx = { transaction_hash: result.transactionHash };
    elements.txLink.href = `https://sepolia.voyager.online/tx/${tx.transaction_hash}`;
    elements.txLink.classList.remove('hidden');
    status('Transaction submitted. Waiting for Sepolia confirmation.');
    const receipt = await rpc.waitForTransaction(tx.transaction_hash, {
      retryInterval: 4000, successStates: ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'],
    });
    if (!receipt.isSuccess()) throw new Error('The transaction did not succeed. Check its explorer page.');
    const events = receipt.events.filter(event => same(event.from_address, POOL));
    const withdrawal = events.find(event => same(event.keys[0], hash.getSelectorFromName('Withdrawal')) &&
      same(event.keys[1], recipient) && same(event.keys[2], selected.address) && same(event.data[3], amount));
    const used = events.find(event => same(event.keys[0], hash.getSelectorFromName('NoteUsed')) && same(event.keys[1], nullifier));
    const created = events.find(event => same(event.keys[0], hash.getSelectorFromName('EncNoteCreated')));
    const destinationAfter = await balanceOf(rpc, selected.address, recipient);
    if (!withdrawal || !used || destinationAfter < destinationBefore + amount ||
        (remainder > 0n && !created)) {
      throw new Error('The transaction settled, but its final balance or events need review. Use the transaction link and reload your note file.');
    }
    if (remainder === 0n) {
      state.note = null; renderNote();
      status(`${format(amount)} ${selected.symbol} reached the receiving wallet. The private note was fully spent.`, 'success');
      return;
    }
    status('Withdrawal confirmed. Finding the new private change note.');
    let change;
    for (let i = 0; i < 12 && !change; i++) {
      const notes = await discover(pkg, rpc, transfers);
      change = notes.find(item => same(item.id, created.keys[1]));
      if (!change) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (!change || !same(change.amount, remainder) || change.open !== false) {
      throw new Error('Withdrawal succeeded, but the new note was not indexed yet. Reload the original file and select “Find available balance” to recover it.');
    }
    const nextPackage = packageFor(change, pkg, tx.transaction_hash);
    state.package = nextPackage;
    state.note = change;
    renderNote();
    offerDownload(nextPackage, `${format(amount)} ${selected.symbol} reached the wallet. ${format(remainder)} ${selected.symbol} remains private. Download the new note file now.`);
  } catch (error) { status(error.message || 'Withdrawal failed.', 'error'); }
  finally { busy(false); }
});

elements.download.addEventListener('click', () => {
  if (!state.exportNote) return;
  const id = hex(state.exportNote.noteId).slice(2, 12);
  downloadJson(state.exportNote, `tornado-sepolia-note-${id}.json`);
});
elements.downloadChange.addEventListener('click', () => {
  if (!state.exportChangeNote) return;
  downloadJson(state.exportChangeNote, `tornado-sepolia-strk-change-${hex(state.exportChangeNote.noteId).slice(2, 12)}.json`);
});
