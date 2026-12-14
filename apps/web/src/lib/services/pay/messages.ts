// What a payer sees. Plain English, sentence case, no em dashes. The wording of the mock is kept where it fits.
export const PAY_MESSAGES = {
  rejected: "Payment not sent. Nothing left your wallet.",
  network: "The network didn’t answer, so nothing was sent. Try again in a moment.",
  noWallet: "Connect a Solana wallet first, then pay.",
  noWalletInstalled: "We couldn’t find a Solana wallet in this browser. Install one such as Phantom, Solflare or Backpack, then try again.",
  walletFailed: "Your wallet couldn’t send the payment. Nothing was taken. Try again.",
  walletNoDevnet: "That wallet can’t pay on the test network. Switch it to Solana devnet and try again.",
  connectFailed: "Your wallet didn’t connect. Nothing was taken. Try again.",
  walletNoAccount: "That wallet didn’t share an address. Nothing was taken. Try again.",
  expired: "The payment took too long to approve and has expired. Nothing was taken. Try again.",
  failedOnChain: "The network turned the payment down, so nothing was taken. Try again, or check your balance.",
  unconfirmed: "We sent the payment but haven’t seen it confirmed yet. Check your wallet before paying again, so you don’t pay twice.",
  // the send threw, so the node may or may not have the payment
  sendUnknown: "We couldn’t tell if the payment reached the network. Check your wallet before paying again, so you don’t pay twice.",
  testDollarsUnknown: "We didn’t hear back about your test dollars. Check your wallet in a minute before asking again.",
  amountChanged: "This invoice’s amount changed after the page opened, so nothing was sent. Reload the page to see the new amount.",
  connectSlow: "Your wallet didn’t answer, so it isn’t connected. Nothing was taken. Open your wallet and try again.",
  badTransaction: "Pawket couldn’t prepare the payment. Nothing was taken. Try again in a moment.",
  tokenNotTaken: (what: string) => `Pawket can’t take ${what} for this invoice yet. It is paid in the dollars it is set up for, so pick USDC on Solana.`,
  chainNotTaken: "Paying from another chain isn’t switched on yet, so nothing was sent. Pick USDC on Solana.",
} as const;
