import "server-only";
import { headers } from "next/headers";
import { cancelInvoice, listInvoices, saveInvoice } from "@/lib/data/invoices";
import { getProfile } from "@/lib/data/profile";
import { getWalletAddress } from "@/lib/data/wallet";
import { getRates } from "@/lib/live/rates";
import { rpcReader } from "@/lib/pay/chain";
import { onCluster } from "@/lib/pay/network";
import type { Deps } from "./core";

const DEVNET_RPC = "https://api.devnet.solana.com";

/** The real database, chain and rates. Devnet only; the RPC address is the server's own setting and is never returned. */
export async function realDeps(): Promise<Deps> {
  const rpcUrl = process.env.SOLANA_RPC_URL?.trim() || DEVNET_RPC;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return {
    list: listInvoices,
    save: saveInvoice,
    cancel: cancelInvoice,
    walletAddress: getWalletAddress,
    profile: getProfile,
    chain: onCluster(rpcReader(rpcUrl), "devnet", rpcUrl),
    async rate(currency) {
      const r = await getRates(currency);
      return r.ok ? { usdcToLocal: r.data.rate.usdcToLocal, at: r.data.rate.at } : null;
    },
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    origin: host ? `${proto}://${host}` : "https://pawket.app",
  };
}
