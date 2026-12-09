# Pockets client

The TypeScript client for the pockets program in `programs/pockets`: one instruction builder per instruction, the
program's PDAs, account decoders, event readers, and a preview of how a payment splits. The program is the source of
truth; `README.md` in this directory is the client's specification, together with the doc comments in `src/`.

## Code Review Rules

- Every builder produces exactly the instruction the program expects: the discriminator, the argument bytes, and the
  accounts in the program's order with the program's signer and writable flags. A builder that could send money to
  another account than the one its caller named, or from another profile, vault or goal, is P0; any other mismatch
  the program would refuse is P1.
- PDAs are derived with the program's seeds and program id, and `mintFor` gives the pinned mint for the cluster the
  caller names. No mint, program id or address comes from untrusted data.
- Decoders read the program's account layouts exactly, and refuse (throw) on a wrong discriminator, short data, or
  data that is not bytes, as the README says. A decoded field that differs from what the program stored is P1.
- The event readers accept only this program's self-CPI whose only account is the event authority, and never throw
  on hostile transaction data. They cannot see whether a transaction succeeded: the README makes passing only a
  successful transaction's inner instructions the caller's duty. An event accepted from anywhere else, or a
  decoded event field the program did not emit, is P0 if the app could show money that did not move.
- `previewSplit`, `fillGoals` and `validSplit` agree with the program's `allocate.rs` for every input the program
  accepts; a preview that differs from what the program does with the same payment is P1.
- A builder refuses (throws) on input the README says it refuses, and never builds a transaction the README says it
  will not (for example `deposit` with `useSplit: false` from someone other than the owner).
- An exported behaviour different from the README, or a doc comment the code contradicts, is a finding.
- Out of scope: the program itself (reviewed separately), the deployed devnet binary, LazorKit, and the app code.
