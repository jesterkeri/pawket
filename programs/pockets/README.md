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

    programs/pockets/deploy-devnet.sh               # upgrade the live program
    programs/pockets/deploy-devnet.sh <keypair>     # first deploy only

The script reads the program id from `declare_id!`, refuses if `Anchor.toml` disagrees, builds, and deploys to
that id. Upgrades go by address and need only the upgrade authority (the default Solana CLI keypair); the
program keypair (`target/deploy/pockets-keypair.json`, not in git) is needed only for a first deploy, and the
script refuses one whose address is not the declared id. A fresh `cargo-build-sbf` writes a new random
keypair there, so never pass that file to `solana program deploy` by hand.

Devnet refuses new SBPF v0, v1 and v2 programs (SIMD-0500, active since epoch 1224), so the script builds SBPF
v3 with Agave 4.4 tools (platform-tools v1.57; set `SOLANA_442` to their `bin` folder if it is not the default).
LiteSVM 0.10 cannot load that v3 format, which is why tests and deploys use different builds of the same
source. The public devnet RPC rate-limits buffer writes; the script's retry and fee flags get through. If a
deploy fails, reclaim its buffer with `solana program close <buffer> --bypass-warning --url devnet`.

## What the events cover

Every instruction that changes money or an invoice records an event as self-CPI instruction data
(`emit_cpi!`), which other instructions in the same transaction cannot push out of the record. The app builds
the activity history from these, from successful transactions only, and only from inner instructions this
program signed with its event authority.

Tokens sent straight to the vault with a plain token transfer never run this program, so they have no event
of their own. `reconcile` later books whatever the vault holds beyond the books into Spend and records one
`Reconciled` event for the total, without senders or times. Pawket never shows the vault as an address to pay:
every payment it offers runs `pay_invoice` or `deposit`, which split the money and record who paid what.
