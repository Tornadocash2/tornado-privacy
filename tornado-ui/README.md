# Tornado Sepolia pool UI

This is a deposit and withdrawal page for the Tornado test pool on Starknet Sepolia. It is based on the layout and SDK flow of the upstream `demo/` web app in this repository. The page is restricted to the test pool and its supported STRK, ETH, and TestBTC tokens.

The Tornado brand symbol and favicon use the user supplied `200x200_STORM.png` image, copied to `public/tornado-symbol.png`.

## Use

1. Open the HTTPS page and sign in with its HTTP access credentials.
2. The page opens on **Deposit**. Load a Sepolia test account file with `address`, `privateKey`, and `viewingKey`. An existing Tornado note file also supplies those fields. Choose STRK, ETH, or TestBTC and enter the gross amount. The page shows the 1% fee and the net private note before submission. Use `#withdraw` in the URL to open the withdrawal form directly.
3. Review and confirm. The account signs an exact token approval, the VPS prover builds a proof that withdraws the 1% fee to the collector in the deposited token, and the VPS relayer pays STRK gas. After confirmation, download the private note file.
4. For a withdrawal, choose **Withdraw**, upload a private note package, find its unspent note, enter an amount and a Starknet Sepolia receiving address, and review the withdrawal. After confirmation, download the new note file for any private change. Keep it private. The previous note is spent.

Account and note files are read in the browser tab and are not uploaded as files or saved in browser storage. The account signing key is used in the browser. The proof request sent through `/prover` includes the viewing key and other private proof inputs, so the VPS prover can read them. The page uses the VPS's authenticated Sepolia RPC through `/rpc`; its RPC credential is configured only on the VPS. The UI reaches only the fee policy and private fee submission routes through `/relay`, with the relay bearer token held by the VPS proxy. Use this UI with testnet keys and notes only.

The 1% fee rounds up to the smallest token base unit and must leave a positive net note. This source expects the fee-enforcing pool class, trusted relayer, and collector. The currently deployed Sepolia pool still has the older class; do not deploy this UI build until the on-chain upgrade is verified.

## Build and serve

From this directory, run `../../toolchain/node/bin/node ../node_modules/vite/bin/vite.js build`. Copy `dist/` to `/var/www/tornado` on the testing VPS. Configure Caddy from `Caddyfile.template` with a bcrypt password hash and a root-owned `ALCHEMY_RPC_KEY` environment file loaded by the Caddy service, then reload Caddy. The public hostname is `139.99.46.107.sslip.io`; HTTPS and HTTP Basic authentication cover the UI, RPC proxy, and prover proxy.

This page is for Sepolia testing only. Do not import mainnet keys or notes.
