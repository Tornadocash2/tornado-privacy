import { WalletAccount, constants, hash, typedData } from 'starknet';

const CHAIN_ID = constants.StarknetChainId.SN_SEPOLIA;
const RPC_URL = `${location.origin}/rpc`;
let connected = null;

export async function within(promise, milliseconds, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

export function availableWallets() {
  const seen = new Set();
  const names = new Set(['starknet_braavos', 'starknet_argentX', 'starknet',
    ...Object.getOwnPropertyNames(window).filter(name => /^starknet(?:_|$)/i.test(name))]);
  return [...names].map(name => {
    try { return [name, window[name]]; } catch { return [name, null]; }
  }).filter(([, provider]) => {
    if (!provider || typeof provider.request !== 'function' || seen.has(provider)) return false;
    seen.add(provider);
    return true;
  }).map(([id, provider]) => ({ id, name: provider.name || id, provider }));
}

export function refreshWalletChoices(select) {
  const wallets = availableWallets();
  const previous = select.value;
  const labels = [{ id: '', name: wallets.length ? 'Select a wallet' : 'Looking for a Starknet wallet…' },
    ...wallets];
  if (select.options.length === labels.length && labels.every((item, index) =>
    select.options[index].value === item.id && select.options[index].textContent === item.name)) return wallets;
  select.replaceChildren(...labels.map(item => new Option(item.name, item.id)));
  if (wallets.some(wallet => wallet.id === previous)) select.value = previous;
  else if (wallets.length === 1) select.value = wallets[0].id;
  return wallets;
}

export function watchWalletChoices(select) {
  const refresh = () => refreshWalletChoices(select);
  refresh();
  select.addEventListener('focus', refresh);
  select.addEventListener('pointerdown', refresh);
  window.addEventListener('focus', refresh);
  window.addEventListener('starknet#initialized', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(refresh, 2000);
  return refresh;
}

export async function connectWallet(id) {
  const selected = availableWallets().find(item => item.id === id);
  if (!selected) throw new Error('Wallet extension not found. Unlock it and try again.');
  const account = await within(WalletAccount.connect({ nodeUrl: RPC_URL }, selected.provider),
    120_000, 'Wallet approval timed out. Unlock the wallet and try again.');
  const walletChain = await within(selected.provider.request({ type: 'wallet_requestChainId' }),
    20_000, 'Could not read the wallet network. Try reconnecting.');
  const normalizedChain = walletChain === 'SN_SEPOLIA' ? CHAIN_ID : walletChain;
  if (normalizedChain !== CHAIN_ID) {
    throw new Error('Select Starknet Sepolia in your wallet, then reconnect.');
  }
  connected = { id, account, address: account.address };
  const invalidate = () => {
    if (connected?.account !== account) return;
    connected = null; window.dispatchEvent(new Event('tornado-wallet-changed'));
  };
  if (typeof selected.provider.on === 'function') {
    selected.provider.on('accountsChanged', invalidate);
    selected.provider.on('networkChanged', invalidate);
  }
  window.dispatchEvent(new Event('tornado-wallet-changed'));
  return connected;
}

export function currentWallet() { return connected; }

// The pool verifies a SNIP-12 CallSet over the synthetic compile_actions call.
// A browser wallet signs this typed message; it never signs a synthetic transaction.
export function callSetMessage(calls, chainId = 'SN_SEPOLIA') {
  return {
        domain: { name: 'CallSet', version: '1', chainId, revision: '1' },
        types: {
          StarknetDomain: [
            { name: 'name', type: 'shortstring' }, { name: 'version', type: 'shortstring' },
            { name: 'chainId', type: 'shortstring' }, { name: 'revision', type: 'shortstring' },
          ],
          CallSet: [{ name: 'Calls', type: 'Call*' }, { name: 'AdditionalData', type: 'felt*' }],
          Call: [{ name: 'To', type: 'ContractAddress' }, { name: 'Selector', type: 'selector' },
            { name: 'Calldata', type: 'felt*' }],
        },
        primaryType: 'CallSet',
        message: { Calls: calls.map(call => ({ To: call.contractAddress,
          Selector: hash.getSelectorFromName(call.entrypoint), Calldata: call.calldata ?? [] })),
          AdditionalData: [] },
  };
}

export function proofSigner(wallet) {
  return {
    async signTransaction(calls) {
      const message = callSetMessage(calls);
      // Keep the encoding check here: this message must bind the address the pool checks.
      typedData.getMessageHash(message, wallet.address);
      if (currentWallet()?.account !== wallet.account || currentWallet()?.address !== wallet.address) {
        throw new Error('Wallet changed. Reconnect before signing.');
      }
      return wallet.account.signMessage(message);
    },
  };
}

export function downloadJson(value, name) {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
