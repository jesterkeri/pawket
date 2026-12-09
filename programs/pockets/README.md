# pockets

The on-chain program that splits each payment (Circle USDC on mainnet, Pawket's test dollars on devnet) into
the owner's pockets. Devnet only, test funds only.

Program id: `65fNUkFcqv13aAmqNJuCGUtCBiVWAsAYqsbKfnCmAgcM` (devnet).

## Trust model

Under this code, only the owner's signature moves money out of the vault or between pockets, and a locked
goal's money stays until its date. Two things sit outside that promise:

- **The upgrade authority.** On devnet the program is upgradeable, and the upgrade authority is Pawket's
  deploy wallet (`HXN8oAJFnbaeGLwLdJ129qwSrXUv4xfZ2Em8myu4rciy`). Whoever holds it could replace this code
  with code that moves money or ignores locks. That is accepted for devnet with test funds, so fixes can
  ship. Before any mainnet use, the program is made immutable after an independent audit, or the authority
  moves to a multisig.
- **What a withdrawal reaches.** A withdrawal only goes to a token account whose authority is the owner's
  address. For a smart-wallet owner (a PDA of another program), the money is then spendable only if that
  wallet program can sign token transfers. Pawket supports LazorKit only. This unit tests a stand-in
  wallet program; LazorKit itself is tested on devnet, with a withdrawal followed by a transfer out, when
  the client is built, and that test has not run yet. On mainnet, Circle's powers over USDC (it can freeze token accounts) also
  apply; the devnet test-dollar mint has no freeze authority.

The order of the pockets is for display only: each pocket takes its share of a payment independently.

## Money on devnet

On mainnet a profile holds Circle's USDC only. On devnet it holds Pawket's test dollars instead
(`7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z`, 6 decimals, no freeze authority), which the app gives to
testers and to the clients who pay them, so nobody needs an outside faucet. They are worth nothing. Pawket
holds the mint authority, server-side only.

Every instruction after `init_profile` checks that the profile holds the pinned mint, and the ones that
touch token accounts also check those accounts' mint. A profile made before the devnet pin changed
(holding another mint) is frozen: no instruction accepts it, so it can take no payment, withdraw nothing,
and its pockets, goals, invoices and settings can no longer change. Its tokens stay in its vault.

## Accounts made before the beta

Profile and vault addresses come from the owner's wallet alone, and nothing closes or migrates a profile, so
a wallet whose profile is frozen cannot start a new one with the same program. Invoice accounts and the
`InvoiceOpened` event also gained a field (the invoice's own split), so ones written by earlier builds do not
decode with this one. Before this build the only accounts under the devnet program were one throwaway
smoke-test profile, with one goal and one invoice, made by Pawket itself (checked on 2026-12-07). They are
retired, not migrated, and later tests use a new wallet. No tester or user is affected. Once testers have
accounts, any change to an account or event layout ships with its own transition (a versioned layout or a
new program id) and is reviewed like any other change.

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

Every instruction that changes money, an invoice or a setting records an event as self-CPI instruction data
(`emit_cpi!`), which other instructions in the same transaction cannot push out of the record. The app builds
the activity history from these, from successful transactions only, and only from inner instructions this
program signed with its event authority.

Settings events carry the values as they now stand, so the history can explain why a later payment split
the way it did: `ProfileCreated` (owner, mint, split and order; shown as a quiet "Pockets set up" entry),
`SplitChanged`, `TargetsChanged` (Bills and Buffer targets), `GoalCreated` and `GoalUpdated` (target and
unlock time; 0 is flexible).

Tokens sent straight to the vault with a plain token transfer never run this program, so they have no event
of their own. `reconcile` later books whatever the vault holds beyond the books into Spend and records one
`Reconciled` event for the total, without senders or times. Pawket never shows the vault as an address to pay:
every payment it offers runs `pay_invoice` or `deposit`, which split the money and record who paid what.
