# Submission fields: Long Tail, Consumer Apps with CoinGecko Data

Ready to paste, in the form's order. The form's character limits were not published (NOT FOUND), so each answer is kept short.

## Project name

Pawket

## One-line pitch

A money companion for people paid in dollars on Solana: invoices anyone can pay, each payment split into pockets on chain, and your money in your own currency, priced by CoinGecko.

## Live app

https://pawket-beta.vercel.app

## GitHub repository

https://github.com/jesterkeri/pawket (public). TO CONFIRM: `main` must hold this README before submitting; on 15 Dec it still pointed at the old `frontend` branch.

## Demo video (up to 3 minutes, public)

TO FILL: the YouTube, Loom or X link.

## What role does the CoinGecko API play?

CoinGecko turns dollars on a chain into an answer in someone's own currency, and helps tell whether a token can be trusted. `/simple/price` prices the balance on Home and converts an invoice priced in naira, rupees or pounds into the USDC the client pays. `/coins/usd-coin/market_chart/range` values each past payment at the rate on the day it landed, so Activity shows what money was worth when it arrived, not only today. `/coins/solana/contract/{mint}` and the onchain `/tokens/{mint}/info` and `/pools` endpoints feed the wallet check on mainnet tokens: is it listed, does anyone trade it. On devnet, where CoinGecko has no tokens, the check still compares each token with the verified mint, so a fake token named USDC is called out before anyone trusts it. Without CoinGecko, Pawket could only show token amounts in dollars.

## How does your project use Solana?

A user signs in with email, Google or a demo account and gets a LazorKit passkey smart wallet: no seed phrase and no SOL to buy. An Anchor program on devnet (65fNUkFcqv13aAmqNJuCGUtCBiVWAsAYqsbKfnCmAgcM) holds their pockets: each invoice opens on chain, and when a client pays it, the program splits the payment into Bills, Tax, Goals, Buffer and Spend in the same transaction. Invoices are Solana Pay transaction requests and Solana Actions, so a devnet wallet such as Phantom or a Blink can pay them. Pawket pays the network fees, for the payer and for the user's own wallet. Home and Activity read the wallet's history and the program's events from the chain. Money is Pawket's own devnet test dollars.

## Team X handles

TO FILL.

## Feedback on the CoinGecko API (optional)

TO FILL if wanted. A candidate: CoinGecko has no devnet data, so on devnet every token other than the verified test mint shows as unknown in the wallet check; a devnet or test-network flag in the onchain endpoints would let consumer apps demo token checks without mainnet funds.

## Deliverables

| Item | Status |
|---|---|
| Live app link | pawket-beta.vercel.app |
| Public GitHub repo | TO FILL: confirm the repository is public and the README is on the linked branch |
| Demo video, up to 3 minutes, public | TO RECORD |
| README with setup, `.env.example`, CoinGecko and Solana sections | In the repository |
| Two to four screenshots | TO ADD from the preview walk |
| CoinGecko attribution where its data is shown | A linked credit beside every place CoinGecko data appears: Home, Me, Activity, Invoices, new invoice, Pay page, the bell, Tax, Your wallet |
