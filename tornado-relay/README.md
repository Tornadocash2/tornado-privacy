# Tornado Sepolia test relay

This localhost-only service submits proven `apply_actions` calls to the pinned Tornado Sepolia test pool from a dedicated funded relayer account. The relayer pays Starknet gas. It accepts a 2 MB maximum request body with a bearer token and `{call, proof: {data, proofFacts}}`.

This tests a separate transaction submitter. It is not an AVNU paymaster and does not provide production abuse controls. It is bound to `127.0.0.1:9903`. The public UI proxy exposes the fee policy, private token fee deposit, and proven withdrawal routes; the proxy supplies the relay bearer token server-side.

`GET /fee-policy` publishes the 1% policy and enabled Sepolia tokens: STRK, ETH, and TestBTC. `POST /submit-private-token-fee` accepts a single gross deposit with an exact 1% private withdrawal in the same token to the collector. The user signs a SNIP-9 v2 approval for the gross amount; the relayer runs that approval and the proven pool action atomically. The relay checks the token, depositor, collector, fee, approved amount, and absence of unrelated actions. Smart-wallet signature arrays are forwarded intact to the account contract for verification. The updated pool class independently enforces the relayer and fee checks. The legacy one-time fee routes have been removed, and generic `POST /submit` rejects inbound actions.

`POST /submit-test-swap` permits only a proof-backed withdrawal of private STRK to the pinned test swap contract, creation of one private TestBTC output note, and invocation of that contract for the same amount and note. It rejects public token deposits and unrelated calls. The test swap exchanges 1 STRK for 1 freely mintable TestBTC before the pool takes its 1% TestBTC output fee. This is a fixed test quote with no market value or real BTC liquidity. The UI retains any unused STRK as a private change note. The test swap deployment and funding transactions are in `test-swap-deployment.json`.

The proof-backed Sepolia test in `test-swap-e2e-result.json` deposited 0.01 STRK with a 0.0001 STRK deposit fee, then swapped 0.005 private STRK into 0.00495 private TestBTC after a 0.00005 TestBTC output fee. It verified both the TestBTC output note and 0.0049 STRK change note. The test account's note files are held outside the repository.

The fee-enforcing class is active on the Sepolia pool. The relay starts only when the on-chain class, trusted relayer, collector, and caller-paid STRK fee match its pinned configuration.

Build with `./node_modules/.bin/esbuild tornado-relay/relay.mjs --bundle --platform=node --format=esm --target=node24 --outfile=tornado-relay/dist/relay.mjs` from the repository root. The VPS systemd service loads the existing Alchemy key from `/etc/caddy/tornado-rpc.env` and reads a mode-600 relayer account and bearer token from `/home/ubuntu/tornado-relay/`. Never commit those files.
