# Tornado Sepolia test relay

This localhost-only service submits proven `apply_actions` calls to the pinned Tornado Sepolia test pool from a dedicated funded relayer account. The relayer pays Starknet gas. It accepts a 2 MB maximum request body with a bearer token and `{call, proof: {data, proofFacts}}`.

This tests a separate transaction submitter. It is not an AVNU paymaster and does not provide production abuse controls. It is bound to `127.0.0.1:9903`. The UI proxy exposes only the fee policy and private token fee deposit routes behind HTTP Basic authentication; the proxy supplies the relay bearer token server-side.

`GET /fee-policy` publishes the 1% policy and enabled Sepolia tokens: STRK, ETH, and TestBTC. `POST /submit-private-token-fee` accepts a single gross deposit with an exact 1% private withdrawal in the same token to the collector. The user signs a SNIP-9 v2 approval for the gross amount; the relayer runs that approval and the proven pool action atomically. The relay checks the token, depositor, collector, fee, approved amount, and absence of unrelated actions. The updated pool class independently enforces the relayer and fee checks. The legacy one-time fee routes have been removed, and generic `POST /submit` rejects inbound actions.

This source is prepared for the fee-enforcing pool class. Do not install it on the VPS until the pool upgrade, trusted relayer, and collector are verified on-chain; startup intentionally fails if any differs.

Build with `../node_modules/.bin/esbuild tornado-relay/relay.mjs --bundle --platform=node --format=esm --target=node24 --outfile=tornado-relay/dist/relay.mjs` from the repository root. The VPS systemd service loads the existing Alchemy key from `/etc/caddy/tornado-rpc.env` and reads a mode-600 relayer account and bearer token from `/home/ubuntu/tornado-relay/`. Never commit those files.
