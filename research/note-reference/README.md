# Screened note creation reference regression

Reference repository: https://github.com/starkware-libs/starknet-privacy
Pinned release: PRIVACY-0.14.4-RC.2
Pinned commit: f7fb72a9a7d0cb1a2ad447fec55c1207029ae093

This test is intentionally **not** integrated into the customized Pool-Testing
SDK. Use a clean, separate upstream checkout with the matching upstream
contract, SDK, and freshly built artifacts. The test asserts the pinned commit
and an unchanged tracked source tree. Do not reuse artifacts from Pool-Testing.

The regression is limited to local devnet mock balances and a same-account
deposit. It checks note creation and discovery, rejection of a subsequent
un-attested deposit, and preservation of the original note after rejection.
It uses upstream simulated proofs and test screening attestations, not genuine
cryptographic proof verification. It does not test anonymous transfers,
withdrawal, real assets, or public network deployment.

Place screened-self-deposit.test.ts in the clean reference checkout's sdk/tests
directory and run it as a targeted Vitest regression with coverage disabled
for this individual test. Use the upstream devnet setup and dev-profile contract
artifacts described in the upstream repository. Keep the original screening,
auditor, and authentication interfaces intact.

The test has been authored against upstream source interfaces; execution has
not yet been verified. A successful reference test does not establish that the
modified Pool-Testing contract supports note generation. The custom contract
constructor mismatch remains a separate unresolved issue.

Sources:
- https://github.com/starkware-libs/starknet-privacy/blob/f7fb72a9a7d0cb1a2ad447fec55c1207029ae093/sdk/tests/devnet.test.ts
- https://github.com/starkware-libs/starknet-privacy/blob/f7fb72a9a7d0cb1a2ad447fec55c1207029ae093/sdk/src/testing/devnet.ts
