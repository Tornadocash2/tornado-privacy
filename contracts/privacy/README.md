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
The currently deployed fee-enforcing class hash is
`0x04b9ec2a4e47af4b9e9cd6f5ba8bcef86aeb4c648b52af08607bf8379ccfac43`.
It replaced class `0x03b507b234b12bc858fa4bf66ad63fd18aaea60e69f5bf4cc79f4bd22e87f7c4`
in [this Sepolia transaction](https://sepolia.voyager.online/tx/0x27bcc7cf8513b90007d741b0f30a14f429f73127ef6e9ab311539034a9a5b6e).
The [configuration transaction](https://sepolia.voyager.online/tx/0x4fd4fdb0e7db091f18be8ab6b27087552da53d939c4009f2d1e41e5576dc385)
set the trusted relayer and fee collector and removed temporary roles.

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

The upgrade rehearsal used a separate Sepolia pool to verify preserved storage,
direct deposit rejection, relayer submission with a 1% fee, and direct withdrawal.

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
