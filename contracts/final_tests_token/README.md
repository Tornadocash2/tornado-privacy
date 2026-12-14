# Final Tests test token and mock swap

This package provides two **test-only** Starknet Sepolia contracts for checking
a pool deposit in STRK, a pool fee in STRK, and a withdrawal in another token.
It does not connect to a live exchange or quote a market price.

`FinalTestsToken` is an 18-decimal ERC-20 named Final Tests Token (`FTT`). Only
the owner can mint. The constructor minted 10 FTT to the test wallet. It was
deployed at
[`0x04c21b462e6c7c93427525a5d0b24ec07b59c06ada7280b90b849cb8973b5bb5`](https://sepolia.voyager.online/contract/0x04c21b462e6c7c93427525a5d0b24ec07b59c06ada7280b90b849cb8973b5bb5)
in [this transaction](https://sepolia.voyager.online/tx/0x05203a25c5eada8ad9fe3b40126244969edc6a80a3f3cf94a409517d48fe9792).

`MockSwap` accepts STRK sent from the privacy pool and returns an equal base
unit amount of FTT through the pool's `privacy_invoke` open-note flow. It checks
that each payout is backed by newly received STRK and that FTT liquidity is
available. It can only be invoked by the configured privacy pool. It was
deployed at
[`0x0192cff90037435dcc3bcc7c033aa4f9b56565f3fb731cc00c662bad263f9308`](https://sepolia.voyager.online/contract/0x0192cff90037435dcc3bcc7c033aa4f9b56565f3fb731cc00c662bad263f9308)
in [this transaction](https://sepolia.voyager.online/tx/0x0796663a681e3f1b3984a70d3b92750a0d9e15685ccc0d6f4720fbca8acfc247).

The test wallet funded the mock swap with 1 FTT in
[this preparation transaction](https://sepolia.voyager.online/tx/0x4b37c69e995913c9340910c268a04c93fb4e611e5cb2463d5f139f4b2f8ee59).

## Proof-backed Sepolia result

The [deposit and mock swap transaction](https://sepolia.voyager.online/tx/0x16333bef9b5eb5a76adcdc8c4b83f1c8e460e2f46e02af3542106047e4dac7c)
deposited 1 STRK, sent it to `MockSwap`, and filled a 1 FTT open note in the
pool. The [withdrawal transaction](https://sepolia.voyager.online/tx/0xba0846c695418a792f2326591210da59410073b124e5e7a17370df0d915cd)
spent that note and returned 1 FTT to the test wallet. Both used real Starknet
proofs. The configured pool fee was 0.001 STRK on each `apply_actions` call,
for 0.002 STRK collected in total. The tests restored the fee amount and
collector to zero, removed the temporary governance roles, and cleared the
wallet's STRK allowance afterward.

This exchange used fixed 1:1 test liquidity; it did not execute a live ETH or
Ekubo market swap.
