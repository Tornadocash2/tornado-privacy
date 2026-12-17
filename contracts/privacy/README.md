# FINAL-TESTS privacy pool

This is the `privacy` Cairo contract package used for the Sepolia pool tests.
The executable contract is in [`src/privacy.cairo`](src/privacy.cairo). It
implements private notes, deposits, withdrawals, proof-fact validation, and
the configurable caller-paid pool fee. The updated class also requires the
trusted relayer for inbound actions and enforces a 1% deposit fee in the deposited
token. Its supporting interfaces, events,
types, and hashes are in the same `src/` directory.

The deployed pool is
[`0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095`](https://sepolia.voyager.online/contract/0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095).
The currently deployed class hash is
`0x03b507b234b12bc858fa4bf66ad63fd18aaea60e69f5bf4cc79f4bd22e87f7c4`.
The fee-enforcing candidate class built from this source is
`0x02c2285e002b53bb1a6f56724d9ce6e51642857f368d62234a9fe129eda81aa`.
It has **not** replaced the deployed class. Until the upgrade and configuration
transactions confirm, direct deposits into the deployed pool remain possible.

## Deposit gate

`apply_actions` rejects direct deposits and external invoke actions unless the
caller equals `get_trusted_relayer()`. The default zero address blocks inbound
actions until an app governor sets a nonzero relayer. Direct deposits must
contain one transfer to the configured fee collector of exactly 1% of the gross
deposit in the same token, rounded up to the smallest token unit. Open-note
deposits have 1% deducted from the received amount before the note is credited.
Withdrawals without inbound actions remain callable directly.

The relay independently validates the signed approval, fee transfer, token,
and collector. Anyone may copy the UI's request and use the relay, but they
cannot bypass the on-chain fee by sending a direct pool deposit. The relayer
operator can still refuse service, so this design depends on its availability.

For an existing pool upgrade, preserve the storage layout, declare the new
class, grant only the temporary upgrade and app governor roles needed to
replace the class, set the trusted relayer and fee collector, then remove the
temporary roles. Verify the new class hash, relayer, collector, zero caller-paid
STRK fee, and a rejected direct deposit before switching the UI and relay.

## Note validation

There is no separate note verifier contract in this branch. The pool's
`use_note` logic checks ownership of the note's subchannel, derives the note
ID, verifies that the note exists and has a nonzero amount, and creates a
write-once nullifier to prevent another spend. Before applying these actions,
`apply_actions` checks the Starknet-provided proof facts, the block validity
window, and the message hash for those actions. The read-only `get_note` and
`nullifier_exists` functions let clients inspect the resulting state.

The note recovery check used during testing was an off-chain SDK test script,
not another deployed contract.

This `FINAL-TESTS` contract has no active auditor key or auditor disclosure
flow. The legacy `get_enc_private_key` view and encrypted auditor fields in
events remain for ABI compatibility and always return or emit zero. It also
does not enforce deposit screening. The caller-paid fee is configured through
`set_fee_amount` and `set_fee_collector` by the app governor.

The copied Cairo source follows `packages/privacy` in this branch. See the parent
[`contracts/README.md`](../README.md) for build instructions and the status
of the other contract packages.
