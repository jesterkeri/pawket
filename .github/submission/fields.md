# Submission answers: Long Tail, Consumer Apps with CoinGecko Data

## Link to the submission

https://pawket-beta.vercel.app

## Public GitHub repository

https://github.com/jesterkeri/pawket

## Project name and one-line pitch

Pawket: kakeibo, the Japanese art of mindful money, rebuilt on Solana. Every dollar that comes in gets a purpose before you spend it: bills, tax, goals, a buffer, and what's left is yours, shown in your own currency with live CoinGecko rates.

## What role does the CoinGecko API play?

CoinGecko turns dollars on a chain into an answer in someone's own currency, and helps tell whether a token can be trusted. `/simple/price` prices the balance on Home and converts an invoice priced in naira, rupees or pounds into the USDC the client pays. `/coins/usd-coin/market_chart/range` values each past payment at the rate on the day it landed, so Activity shows what money was worth when it arrived, not only today. `/coins/solana/contract/{mint}` and the onchain `/tokens/{mint}/info` and `/pools` endpoints feed the wallet check on mainnet tokens: is it listed, does anyone trade it. On devnet, where CoinGecko has no tokens, the check still compares each token with the verified mint, so a fake token named USDC is called out before anyone trusts it. Without CoinGecko, Pawket could only show token amounts in dollars.

## How does your project use Solana?

A user signs in with email, Google or a demo account and gets a LazorKit passkey smart wallet: no seed phrase and no SOL to buy. An Anchor program on devnet (65fNUkFcqv13aAmqNJuCGUtCBiVWAsAYqsbKfnCmAgcM) holds their pockets: each invoice opens on chain, and when a client pays it, the program splits the payment into Bills, Tax, Goals, Buffer and Spend in the same transaction. Savings goals can be locked until a date, and the program enforces it. Invoices are Solana Pay transaction requests and Solana Actions, so a devnet wallet such as Phantom or a Blink can pay them. Pawket pays the network fees, for the payer and for the user's own wallet. Home and Activity read the wallet's history and the program's events from the chain. Money is Pawket's own devnet test dollars.

## Feedback on building with the CoinGecko API

The historical range endpoint made "worth what it was on the day" simple to build. CoinGecko has no devnet data, so on devnet every token other than the verified test mint shows as unknown in our wallet check. A test-network flag, or a few sample devnet tokens, on the onchain endpoints would let consumer apps demo token checks without mainnet funds.
