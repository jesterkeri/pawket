// What a person sees. Plain English, no crypto words, no em dashes.
export const MESSAGES = {
  signedOut: "You're signed out. Sign in again to get your test dollars.",
  // the request names the account it was made for, and another one is signed in now (another tab signed in)
  otherAccount: "You're now signed in to a different account, so no test dollars were sent. Reload the page to continue.",
  unavailable: "Test dollars aren't available right now. Try again later.",
  busy: "We couldn't send your test dollars just now. Try again in a moment.",
  // the send may or may not have reached the network: true either way, and asking again cannot mint twice
  unconfirmed: "We couldn't confirm your test dollars yet. Check your balance in a minute before asking again.",
  unreachable: "We can't check your sign-in right now. Try again in a moment.",
  badRequest: "That request didn't look right. Reload the page and try again.",
  badWallet: "That wallet address doesn't look right.",
  notPasskeyWallet: "Test dollars go only to a Pawket passkey wallet. Set up your wallet in Pawket, then try again.",
  noWallet: "Finish setting up your wallet first, then you can get your test dollars.",
  // the wallet changed between reading it and reserving the grant: nothing was sent
  walletChanged: "Your wallet changed just now. Try again.",
  // also for an account whose wallet or inbox already had them on another account
  alreadySignup: "Test dollars were already sent to this account, its wallet or its email.",
  // an earlier send is not confirmed yet: it may still arrive, or be given back if it never can
  pending: "Your earlier test dollars aren't confirmed yet. Check your balance in a minute.",
  // another account's grant for this wallet or email is not confirmed yet
  held: "Test dollars for this wallet or email are still being confirmed. Try again in a few minutes.",
  // another wallet's grant for this invoice is not confirmed yet: it may still arrive, or be given back if it never can
  invoiceHeld: "Test dollars for this invoice are still being confirmed. Try again in a few minutes.",
  noEmail: "Sign in with your Google account to get your test dollars.",
  invoiceNotOpen: "This invoice isn't open, so we can't send test dollars for it.",
  invoiceNotDollars: "Test dollars only cover invoices priced in US dollars.",
  invoiceAmount: "We can't work out a test dollar amount for this invoice.",
  overCap: "This invoice is more than we can send in test dollars.",
  invoiceChanged: "This invoice just changed. Reload the page and try again.",
  alreadyInvoice: "Test dollars were already sent for this invoice.",
  walletLimit: "This wallet already got test dollars today. Try again tomorrow.",
  // true also when what is left today is less than this invoice
  globalCap: "We've reached today's limit for test dollars. Try again tomorrow.",
  // the shared sign-up limit; the wait is known only when no sign-up is still unconfirmed
  signupCap: (retrySeconds: number | null): string => {
    const base = "We've reached today's limit for new test dollar accounts.";
    if (retrySeconds === null || !Number.isFinite(retrySeconds)) return `${base} Try again later.`;
    const hours = Math.max(1, Math.ceil(retrySeconds / 3600));
    return `${base} Try again in about ${hours} ${hours === 1 ? "hour" : "hours"}.`;
  },
  // today's limit is held by sends not confirmed yet: some may be given back
  capPending: "Test dollars are busy right now. Try again in a few minutes.",
};
