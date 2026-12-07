# Start here: building Pawket from the frontend branch

You are the Claude Code build agent for **Pawket**, a money companion on Solana for the CoinGecko Long Tail hackathon (Consumer Apps track). Freeze: **Sat 12 Dec 2026**. Submit by **Tue 15 Dec 2026, 23:59 UTC**.

## Branches

- **`frontend`** (this branch): the complete frontend, designed and approved page by page by Joshua, running on mock data. This is your base.
- **`main`**: kept minimal on purpose. **Never merge `frontend` into `main`.** Do your work on new branches made from `frontend` (for example `build/pockets-program`, `build/coingecko`) and open pull requests into `frontend`.

## Read, in this order

1. `FRONTEND_NOTES.md`: what's built, every screen, its data and demo states, the rules agreed for each page, and the gotchas. Where it differs from the older docs on anything frontend, it wins.
2. `docs/CLAUDE_CODE_HANDOFF.md`: the build brief (stack, CoinGecko as the decision engine, the pockets program, "anyone can pay", day by day, definition of done). Read "Caracal" as "Pawket" (same product, rebuilt fresh).
3. `docs/BRIEF_CARD.md`: the hackathon card (rules, judging, demo). Wins on scope.
4. `docs/FRONTEND_SCOPE.md` and `docs/DECISIONS.md`: which features are on and which are locked, and decisions made in planning.

## Your job

Make the frontend real without redesigning it:

- Replace each `get*` / `mock*` in `apps/web/src/lib/mock/index.ts` with the real service, keeping the types. Components should not need to change.
- Build what the brief describes behind those contracts: the Solana pockets program, the server-side CoinGecko client (key never in the client or the repo), the public pay flow (Solana Pay, Blink, USDC/USDT/SOL, CCTP from other chains), the tax engine with rules as data, sign-in with an embedded wallet and sponsored fees.
- Keep the locked features locked (`apps/web/src/lib/features.ts`): card, debts, milestones, escrow, transfer (send to a bank), receiveLocal, agent, yield, referrals. Their screens stay as "Coming soon".
- Don't change the look, the copy, the navigation or the Pawket companion without asking Joshua. If something in the UI can't work as built, stop and tell him, with an alternative.

## Rules that don't bend

Non-custodial (Pawket never holds money or keys). Never ask for or show a seed phrase. Devnet first. CoinGecko key server-side only. Tax is an estimate with a source on every number; refuse rather than guess. No em dashes in UI text or docs. Plain English, no crypto jargon.

## Run it

```
cd apps/web
pnpm install
pnpm dev
```

Then open `/signin` (or `/home` to skip sign-in). Each page's demo states are listed in `FRONTEND_NOTES.md`.
