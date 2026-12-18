# Tornado Sepolia pool UI

This is a deposit and withdrawal page for the Tornado test pool on Starknet Sepolia. It is based on the layout and SDK flow of the upstream `demo/` web app in this repository. The page is restricted to the test pool and its supported STRK, ETH, and TestBTC tokens.

The Tornado brand symbol and favicon use the user supplied `200x200_STORM.png` image, copied to `public/tornado-symbol.png`.

## Use

1. Open the HTTPS page. No site username or password is required.
2. The page opens on **Deposit**. Connect a Starknet Sepolia wallet, choose STRK, ETH, or TestBTC, and enter the gross amount. Download the fresh note setup file and confirm that you saved it before reviewing the deposit. An older wallet registration does not require an earlier recovery file. The setup file contains the new note account's signing and viewing keys. Keep it private. It can resume an interrupted deposit or recover a confirmed note if the final download was missed.
3. Review and confirm. Your wallet pays Sepolia gas to deploy the note account and transfer the chosen tokens to it. The VPS relayer pays gas for its viewing-key registration and the pool deposit. The note account signs the private deposit proof and an exact SNIP-9 v2 token approval. The pool takes the 1% service fee in the deposited token and creates the remaining private note for that account. Download the final note file after confirmation. If the process stops after the wallet transfer, keep the saved setup file. If the relay submission may have started, use Withdraw with that file to check for a completed note before retrying the deposit.
4. On **Withdraw**, upload the note file or its setup backup, find the balance, choose an amount and any Starknet Sepolia receiving address, and review. No wallet connection is needed: the note file carries the note account's signing key. The relayer pays transaction gas. After a partial withdrawal, download the new change note. Older wallet-linked note files are no longer accepted by this test UI.

Account and note files are read in the browser tab and are not uploaded as files or saved in browser storage. Wallet signing keys remain in the extension. The note setup and final note files contain a separate account signing key: **anyone with either file can spend its notes**. Losing both can make the private balance unrecoverable. The wallet's public transfer to the note account is visible on Sepolia. The proof request sent through `/prover` includes the viewing key and other private proof inputs, so the VPS prover can read them. The page uses the VPS's authenticated Sepolia RPC through `/rpc`; its RPC credential is configured only on the VPS. The UI reaches the fee policy, private fee deposit, and withdrawal routes through `/relay`, with the relay bearer token held by the VPS proxy. Use this UI with testnet keys and notes only.

The 1% fee rounds up to the smallest token base unit and must leave a positive net note. The fee-enforcing pool class, trusted relayer, and collector are active on Sepolia. The public page is served at the hostname configured in Caddy.

## Tor access

Open `http://4xvqlixrkcajagrxzfy2pkqknk277r4bw2clpencfbupgjatnjlkklad.onion/` in Tor Browser. The public HTTPS page also sends an `Onion-Location` header, which lets Tor Browser offer the onion version. The onion service maps its port 80 to Caddy on `127.0.0.1:9081`; it serves the same UI, `/rpc`, `/prover`, and `/relay` routes. The onion service's private key stays on the VPS under `/var/lib/tor/tornado-ui/` and must not be committed to the repository.

The VPS has Tor's v3 onion service configured in `/etc/tor/torrc` with `HiddenServiceDir /var/lib/tor/tornado-ui/` and `HiddenServicePort 80 127.0.0.1:9081`. The deployed Caddyfile is based on [Caddyfile.onion.template](Caddyfile.onion.template); its RPC and relay credentials still come from the Caddy service environment. The onion page, fee-policy route, and Sepolia RPC were checked through Tor. Wallet extension signing in Tor Browser has not been tested; Tor Browser does not include Braavos by default, and Tor recommends against adding extensions because they can weaken privacy.

## Build and serve

From this directory, run `npm run build` with Node 20.19 or newer. Copy `dist/` to `/var/www/tornado` on the testing VPS. Configure Caddy from `Caddyfile.template` with `TORNADO_PUBLIC_HOST` set to the UI's DNS hostname and a root-owned `ALCHEMY_RPC_KEY` environment file loaded by the Caddy service, then reload Caddy. HTTPS covers the public UI, RPC proxy, prover proxy, and relay routes. The deployment scripts use the local Caddy RPC endpoint by default; set `SEPOLIA_POOL_RPC` when running them elsewhere. Public RPC and proving requests consume provider and VPS capacity.

This page is for Sepolia testing only. Do not import mainnet keys or notes.
