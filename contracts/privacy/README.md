# FINAL-TESTS privacy pool

This is the `privacy` Cairo contract package used for the Sepolia pool tests.
The executable contract is in [`src/privacy.cairo`](src/privacy.cairo). It
implements private notes, deposits, withdrawals, proof-fact validation, and
the configurable caller-paid pool fee. Its supporting interfaces, events,
types, and hashes are in the same `src/` directory.

The deployed pool is
[`0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095`](https://sepolia.voyager.online/contract/0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095).
The class hash is
`0x03b507b234b12bc858fa4bf66ad63fd18aaea60e69f5bf4cc79f4bd22e87f7c4`.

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

The copied Cairo source and package manifest match `packages/privacy` at
commit `97e380382c798d28aa11452e77d786e55d201b51`. See the parent
[`contracts/README.md`](../README.md) for build instructions and the status
of the other contract packages.
