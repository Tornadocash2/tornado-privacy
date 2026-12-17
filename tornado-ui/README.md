# Tornado Sepolia pool UI

This is a deposit and withdrawal page for the Tornado test pool on Starknet Sepolia. It is based on the layout and SDK flow of the upstream `demo/` web app in this repository. The page is restricted to the test pool and its supported STRK, ETH, and TestBTC tokens.

The Tornado brand symbol and favicon use the user supplied `200x200_STORM.png` image, copied to `public/tornado-symbol.png`.

## Use

1. Open the HTTPS page. No site username or password is required.
2. The page opens on **Deposit**. Select an injected Starknet wallet and connect it on Sepolia. If this wallet has not registered a viewing key in the pool, download its recovery file and confirm that you saved it. If it has registered, load the matching recovery or note file. Choose STRK, ETH, or TestBTC and enter the gross amount. The page shows the 1% fee and the net private note before submission. Earlier test account files with `address`, `privateKey`, and `viewingKey` remain supported.
3. Review and confirm. The wallet signs a private CallSet message and an exact SNIP-9 v2 token approval. The VPS prover builds a proof that withdraws the 1% fee to the collector in the deposited token, and the VPS relayer pays STRK gas. After confirmation, download the private note file. A wallet created note file contains a viewing key, never the wallet's signing key.
4. For a wallet created note, connect the same wallet on **Withdraw**, then upload its private note or recovery file. Find its unspent note, enter an amount and a Starknet Sepolia receiving address, and review. The relayer submits the wallet signed proof. After confirmation, download the new note file for any private change. Keep all note and recovery files private. Earlier test account notes still use their original account signing flow.

Account and note files are read in the browser tab and are not uploaded as files or saved in browser storage. Wallet signing keys remain in the extension. The viewing key is random and stored only in the downloaded recovery or note file; losing both files can make the private balance unrecoverable. A previously registered wallet must reuse its original viewing key. The proof request sent through `/prover` includes the viewing key and other private proof inputs, so the VPS prover can read them. The page uses the VPS's authenticated Sepolia RPC through `/rpc`; its RPC credential is configured only on the VPS. The UI reaches the fee policy, private fee deposit, and withdrawal routes through `/relay`, with the relay bearer token held by the VPS proxy. Use this UI with testnet keys and notes only.

The 1% fee rounds up to the smallest token base unit and must leave a positive net note. The fee-enforcing pool class, trusted relayer, and collector are active on Sepolia. The current page is served at [139.99.46.107.sslip.io](https://139.99.46.107.sslip.io/).

## Build and serve

From this directory, run `../../toolchain/node/bin/node ../node_modules/vite/bin/vite.js build`. Copy `dist/` to `/var/www/tornado` on the testing VPS. Configure Caddy from `Caddyfile.template` with a root-owned `ALCHEMY_RPC_KEY` environment file loaded by the Caddy service, then reload Caddy. The public hostname is `139.99.46.107.sslip.io`; HTTPS covers the public UI, RPC proxy, prover proxy, and relay routes. Public RPC and proving requests consume provider and VPS capacity.

This page is for Sepolia testing only. Do not import mainnet keys or notes.
