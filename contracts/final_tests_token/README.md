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
No live swap or private deposit result is claimed here until the proof-backed
transactions are accepted.
