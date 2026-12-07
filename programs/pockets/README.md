# pockets

The on-chain program that splits each USDC payment into the owner's pockets. Devnet only, test funds only.

Program id: `65fNUkFcqv13aAmqNJuCGUtCBiVWAsAYqsbKfnCmAgcM` (devnet).

## Build and test

Tests (LiteSVM) load `target/deploy/pockets.so` and need an SBPF v0 build. They also load a stand-in smart
wallet (`tests/fixtures/wallet`, a program that signs for its PDA and forwards one instruction), built once:

    cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy
    cargo-build-sbf --manifest-path programs/pockets/tests/fixtures/wallet/Cargo.toml --sbf-out-dir target/deploy
    cargo test --manifest-path programs/pockets/Cargo.toml

## Deploy to devnet

Devnet refuses new SBPF v0, v1 and v2 programs (SIMD-0500, active since epoch 1224), so a deploy needs an
SBPF v3 build from Agave 4.4 tools (platform-tools v1.57). LiteSVM 0.10 cannot load that v3 format, which is
why tests and deploys use different builds of the same source.

    R=~/.local/share/solana/install/releases/4.4.2/solana-release/bin
    PATH=$R:$PATH cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy-v3 --arch v3
    $R/solana program deploy target/deploy-v3/pockets.so --program-id target/deploy/pockets-keypair.json \
      --url devnet --max-sign-attempts 50 --with-compute-unit-price 10000

The public devnet RPC rate-limits buffer writes; the last two flags get through. If a deploy fails, reclaim
its buffer with `solana program close <buffer> --bypass-warning --url devnet`.
