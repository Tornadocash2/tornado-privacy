# Tornado Sepolia pool UI

This is a deposit and withdrawal page for the Tornado test pool on Starknet Sepolia. It is based on the layout and SDK flow of the upstream `demo/` web app in this repository. The page is restricted to the test pool and its supported STRK, ETH, and TestBTC tokens.

The Tornado brand symbol and favicon use the user supplied `200x200_STORM.png` image, copied to `public/tornado-symbol.png`.

## Use

1. Open the HTTPS page. No site username or password is required.
2. The page opens on **Deposit**. Select an injected Starknet wallet and connect it on Sepolia. If this wallet has not registered a viewing key in the pool, download its recovery file and confirm that you saved it. If it has registered, load the matching recovery or note file. Choose STRK, ETH, or TestBTC and enter the gross amount. The page shows the 1% fee and the net private note before submission. Earlier test account files with `address`, `privateKey`, and `viewingKey` remain supported.
3. Review and confirm. The wallet signs a private CallSet message and an exact SNIP-9 v2 token approval. The VPS prover builds a proof that withdraws the 1% fee to the collector in the deposited token, and the VPS relayer pays STRK gas. After confirmation, download the private note file. A wallet created note file contains a viewing key, never the wallet's signing key.
4. On **Withdraw**, upload the original note file and find its balance. A wallet created note remains tied to the wallet that made the deposit. Connect that wallet and choose **Step 1: Download portable recovery file**. This only generates a new note-controlled account and a backup file; no funds move yet. Save the backup, then choose **Step 2: Convert note with Braavos** to deploy the account, register its viewing key, and transfer the private note. If the page was closed after Step 1, reload the original wallet-bound note and select **Resume with a saved portable recovery file** before Step 2. The wallet pays Sepolia gas to create that account; the relayer pays gas for viewing-key registration and the private transfer. The UI waits until each transaction is visible at the prover's historical block. Download the new portable note file after conversion. The recovery file can rediscover it if the final download is missed.
5. From any device, upload the portable note file, choose the amount and any Starknet Sepolia receiving address, and review the withdrawal. The file contains the note account's signing key, so no browser wallet or STRK balance in that account is needed. The relayer pays gas. Download the new note file after a partial withdrawal. Earlier test account note files with embedded private keys also work without a wallet.

Account and note files are read in the browser tab and are not uploaded as files or saved in browser storage. Wallet signing keys remain in the extension. A portable recovery or note file contains a separate account signing key: **anyone with that file can spend its notes**. Losing both the portable note and recovery file can make the private balance unrecoverable. A previously registered wallet must reuse its original viewing key. The proof request sent through `/prover` includes the viewing key and other private proof inputs, so the VPS prover can read them. The page uses the VPS's authenticated Sepolia RPC through `/rpc`; its RPC credential is configured only on the VPS. The UI reaches the fee policy, private fee deposit, and withdrawal routes through `/relay`, with the relay bearer token held by the VPS proxy. Use this UI with testnet keys and notes only.

The 1% fee rounds up to the smallest token base unit and must leave a positive net note. The fee-enforcing pool class, trusted relayer, and collector are active on Sepolia. The current page is served at [139.99.46.107.sslip.io](https://139.99.46.107.sslip.io/).

## Build and serve

From this directory, run `npm run build` with Node 20.19 or newer. Copy `dist/` to `/var/www/tornado` on the testing VPS. Configure Caddy from `Caddyfile.template` with a root-owned `ALCHEMY_RPC_KEY` environment file loaded by the Caddy service, then reload Caddy. The public hostname is `139.99.46.107.sslip.io`; HTTPS covers the public UI, RPC proxy, prover proxy, and relay routes. Public RPC and proving requests consume provider and VPS capacity.

This page is for Sepolia testing only. Do not import mainnet keys or notes.
