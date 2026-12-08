# Pockets program

The Anchor program behind Pawket's pockets: a profile owns one dollar vault, split into Spend, Bills, Buffer and
goals. Anyone can pay a profile's invoice or deposit into it; only the owner moves or withdraws, and a goal can be
locked until a date. `README.md` in this directory is the specification: every sentence in it is a claim the program
must keep, together with the doc comments in `src/`.

## Code Review Rules

- Any way for a stranger, the sponsor or a payer to take, redirect or freeze someone else's money is P0. Only the
  profile's owner moves money between pockets or out of the vault; money in a locked goal leaves it only as the
  README says, never before its unlock date.
- After every instruction the pockets never add up to more than the vault holds, and add up to exactly what it
  holds apart from direct transfers not yet reconciled (README); no rounding creates or loses money: a payment's
  parts add up to the payment.
- An invoice is paid at most once, for exactly its amount, only while open, and only into the profile that opened
  it; a cancelled invoice cannot be paid.
- Every path that moves tokens uses the pinned mint for its cluster and the right token accounts, owners and
  authorities; a wrong one is refused with the error the code names.
- No instruction can leave a profile unable to receive, move or withdraw within the documented limits (goal count,
  transaction size, compute).
- Every event the README promises is emitted with fields that are true of the state after the instruction.
- An error code different from the one the code or README names, or a README sentence or doc comment the code
  contradicts, is a finding.
- Out of scope: the deployed devnet binary and its upgrade key (disclosed in the README trust model, to be locked
  before mainnet), LazorKit, Token-2022 mints, and the app and client code.
