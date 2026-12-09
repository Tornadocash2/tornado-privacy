# Account-bound custody fixture (local mock assets only)

Standalone Scarb package for testing a two-argument constructor (mock token
address, fixed depositor address), actual mock ERC-20 balance changes, public
receipt creation, same-account withdrawals and double-spend rejection.

This is not the Privacy contract and does not implement private notes, proof
verification, anonymous transfers, screening changes, or a deployment script.
The mock token is copied from the repository's existing test-token fixture.
Never deploy or use this unaudited fixture with real assets.

From this directory on a local test machine with Scarb and SNForge installed:

```sh
export RAYON_NUM_THREADS="$(nproc)"
export CARGO_BUILD_JOBS="$(nproc)"
snforge test
```

Expected: four tests pass. This package is intentionally outside the root
workspace so it does not change production contract artifacts or dependencies.
