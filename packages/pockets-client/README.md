# @pawket/pockets-client

TypeScript client for the on-chain pockets program in `programs/pockets` (the program is the source of
truth). Built on `@solana/web3.js` 1.x, the same library and major version as the LazorKit wallet in
the app. SHA-256 and base58 come from `@noble/hashes` and `bs58`, the versions web3.js already uses; Borsh is hand-written for these fixed layouts.

## Exports

- Constants: `PROGRAM_ID`, `DEVNET_MINT`, `MAINNET_USDC_MINT`, `mintFor(cluster)` (the caller names
  `"devnet"` or `"mainnet"`), `DECIMALS`, pocket indexes (`BILLS`, `TAX`, `GOALS`, `BUFFER`, `SPEND`) and
  `POCKET_NAMES`, `U64_MAX` (no target), invoice statuses.
- PDAs: `profilePda`, `vaultPda`, `goalPda`, `invoicePda`, `eventAuthorityPda`.
- One builder per instruction, each returning a `TransactionInstruction`: `initProfile`, `setSplit`,
  `setTargets`, `openInvoice`, `setInvoiceAmount`, `cancelInvoice`, `payInvoice`, `deposit`, `withdraw`,
  `moveBetween`, `createGoal`, `updateGoal`, `fundGoal`, `releaseGoal`, `closeGoal`, `reconcile`.
  `payInvoice` and `deposit` take `goalIds` (every goal the profile has, increasing) and pass them as
  writable remaining accounts. `createGoal` takes the profile's current `nextGoalId` as its `goalId`.
- Account decoders: `decodeProfile`, `decodeGoal`, `decodeInvoice` (wrong discriminator, short data, or data that is not a `Uint8Array` or `Buffer` throws; a `Uint16Array` is not bytes). Keys and byte arrays from any JS realm (an iframe, a vm context) are accepted.
- Events: `eventFromInstruction` and `eventsFromInnerInstructions` read `emit_cpi!` events from a successful
  transaction's inner instructions, and accept only this program's self-CPI whose only account is the event
  authority. `decodeEventData` decodes event bytes alone, so it cannot check where they came from: use it only
  on data those two have already accepted. Event data is a `Uint8Array`, a `Buffer`, a plain list of byte values
  or the base58 text RPC JSON carries (at most 466 characters, the longest event); another typed array, such as a
  `Uint16Array`, is not bytes and is refused.
- `deposit` with `useSplit: false` throws unless the payer is the profile owner (the program splits anyone
  else's deposit anyway).
- `previewSplit(amount, shares, rooms)`, `fillGoals`, `validSplit`: pure mirrors of `allocate.rs` for the UI.
  The program stays authoritative.

## Test

The tests run the real program in LiteSVM (the `litesvm` npm package). Build it first, from the repo root:

    cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy
    pnpm -C packages/pockets-client test
    pnpm -C packages/pockets-client typecheck

Expected values in the tests are worked out by hand, except the differential tests, which compare the client's
preview against the program's own PaymentSplit events: adversary-r3 on seeded random inputs, adversary-r9 on one
fixed case (two goals with unlimited rooms).
