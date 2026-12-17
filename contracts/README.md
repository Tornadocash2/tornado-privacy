# FINAL-TESTS contract snapshots

This directory groups the Cairo contracts used or considered for the
`FINAL-TESTS` Sepolia tests as a self-contained Scarb workspace. The four
original Cairo packages were copied from `packages/` at commit
`97e380382c798d28aa11452e77d786e55d201b51`. Their copies are snapshots;
make future contract changes in `packages/` and copy them here deliberately.
The `final_tests_token` package was created for the cross-token test.

| Package | Contract | Sepolia test status |
| --- | --- | --- |
| [`privacy`](privacy/) | Privacy pool account contract, including caller-paid pool fees | Deployed; deposit, withdrawal, and fee deposit completed |
| [`shadow_account_anonymizer`](shadow_account_anonymizer/) | Shadow account anonymizer | Included from source; not deployed in these tests |
| [`ekubo_swap_anonymizer`](ekubo_swap_anonymizer/) | Ekubo swap anonymizer | Deployed on Sepolia for proof backed STRK to ETH swaps through Ekubo test liquidity |
| [`vesu_lending_anonymizer`](vesu_lending_anonymizer/) | Vesu lending anonymizer | Included from source; not deployed in these tests |
| [`final_tests_token`](final_tests_token/) | Owner-minted FTT token and 1:1 mock STRK-to-FTT swap | Deployed; proof-backed deposit, swap, and FTT withdrawal completed |

The tested pool was deployed on Starknet Sepolia at
[`0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095`](https://sepolia.voyager.online/contract/0x01ddf86198ccd47eb5f0e7968f3921c79f5651908f5a8092be627d8681353095)
with class hash
`0x03b507b234b12bc858fa4bf66ad63fd18aaea60e69f5bf4cc79f4bd22e87f7c4`.
The fee-bearing deposit was accepted in
[`0x1c9a3e107e155c571f60a7076d8d6a73584f7819a7e34e6b9c0930b93087379`](https://sepolia.voyager.online/tx/0x1c9a3e107e155c571f60a7076d8d6a73584f7819a7e34e6b9c0930b93087379).

The fee logic is part of the `privacy` contract. The transaction prover is a
service, and proof verification is performed by Starknet; neither is a separate
contract package in this workspace. The STRK token used in tests is an existing
Sepolia token contract, not source owned by this repository.

To build these snapshots, run `scarb --manifest-path contracts/Scarb.toml --release build`
from the repository root with a compatible Scarb installation. The root
[`LICENSE`](LICENSE) applies to these snapshots.
