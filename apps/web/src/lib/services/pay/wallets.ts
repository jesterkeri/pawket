// Browser wallets through the Wallet Standard (browser only). The payer's own wallet signs; nothing of Pawket's is here.
import type { Wallet, WalletAccount } from "@wallet-standard/base";

export const DEVNET = "solana:devnet";

type Api = { register: (...wallets: Wallet[]) => () => void };

const found = new Set<Wallet>();
let started = false;
const watchers = new Set<() => void>();
const changed = () =>
  watchers.forEach((w) => {
    try {
      w();
    } catch {
      /* one watcher failing must not stop the others */
    }
  });

/** Calls `cb` whenever a wallet registers or unregisters; returns the function that stops it. */
export function onWalletsChanged(cb: () => void): () => void {
  watchers.add(cb);
  return () => void watchers.delete(cb);
}

/** The Wallet Standard handshake: wallets announce themselves on `register-wallet`, and are told when the app is ready. */
export function discoverWallets(win: Window | undefined = typeof window === "undefined" ? undefined : window): void {
  if (started || !win) return;
  started = true;
  const api: Api = {
    register: (...ws) => {
      ws.forEach((w) => found.add(w));
      changed();
      return () => (ws.forEach((w) => found.delete(w)), changed());
    },
  };
  try {
    win.addEventListener("wallet-standard:register-wallet", (e) => {
      const cb = (e as CustomEvent).detail;
      if (typeof cb === "function") {
        try {
          cb(api);
        } catch {
          /* a broken wallet must not stop the others */
        }
      }
    });
  } catch {
    /* no event support: no wallets */
  }
  try {
    win.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  } catch {
    /* ignore */
  }
}

const can = (w: Wallet) => {
  try {
    return (
      typeof w.name === "string" &&
      "standard:connect" in w.features &&
      ("solana:signAndSendTransaction" in w.features || "solana:signTransaction" in w.features) &&
      w.chains.includes(DEVNET as never)
    );
  } catch {
    // a wallet registered in a shape that cannot be read is left out, never the others
    return false;
  }
};

/** Installed wallets that can pay on devnet, by name. */
export function installedWallets(): Wallet[] {
  discoverWallets();
  return [...found].filter(can);
}

export type Connected = { wallet: Wallet; account: WalletAccount };

type ConnectFeature = { connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly WalletAccount[] }> };

/** Asks the wallet to connect; the first account with an address that can sign on devnet; "no-devnet" when it shared
 *  accounts but none on devnet; null when it shared none. Throws what the wallet throws. */
export async function connect(wallet: Wallet): Promise<Connected | "no-devnet" | null> {
  const feature = wallet.features["standard:connect"] as ConnectFeature;
  const answer = await feature.connect();
  const listed = Array.isArray(answer?.accounts) && answer.accounts.length ? answer.accounts : Array.isArray(wallet.accounts) ? wallet.accounts : [];
  const shared = listed.filter((a) => typeof a?.address === "string" && a.address.length > 0);
  const account = shared.find((a) => !Array.isArray(a.chains) || a.chains.length === 0 || a.chains.includes(DEVNET as never)) ?? null;
  return account ? { wallet, account } : shared.length ? "no-devnet" : null;
}

type SignAndSend = { signAndSendTransaction: (...i: { account: WalletAccount; chain: string; transaction: Uint8Array }[]) => Promise<{ signature: Uint8Array }[]> };
type Sign = { signTransaction: (...i: { account: WalletAccount; chain: string; transaction: Uint8Array }[]) => Promise<{ signedTransaction: Uint8Array }[]> };

/** The wallet signs and sends the bytes as they came; returns the signature, base58. */
export async function signAndSend(c: Connected, tx: Uint8Array, sendRaw: (signed: Uint8Array) => Promise<string>): Promise<string> {
  const f = c.wallet.features;
  if ("solana:signAndSendTransaction" in f) {
    const [out] = await (f["solana:signAndSendTransaction"] as SignAndSend).signAndSendTransaction({ account: c.account, chain: DEVNET, transaction: tx });
    if (!out?.signature) throw new Error("no signature");
    return base58(out.signature);
  }
  const [out] = await (f["solana:signTransaction"] as Sign).signTransaction({ account: c.account, chain: DEVNET, transaction: tx });
  if (!out?.signedTransaction) throw new Error("no signed transaction");
  return sendRaw(out.signedTransaction);
}

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = "";
  while (n > 0n) {
    s = ALPHABET[Number(n % 58n)]! + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = "1" + s;
  }
  return s;
}
