import "server-only";
import { createCoinGecko } from "@pawket/coingecko";
import { listActivityTags } from "@/lib/data/activity-tags";
import { listInvoices } from "@/lib/data/invoices";
import { getProfile } from "@/lib/data/profile";
import { SIGNED_OUT, authUnreachable, fail, ok } from "@/lib/data/shared";
import { getWalletAddress } from "@/lib/data/wallet";
import { getRates } from "@/lib/live/rates";
import { supabaseServer } from "@/lib/supabase/server";
import { defaultReader } from "./chain";
import type { Deps } from "./load";

const RATE_DOWN = "We couldn’t get today’s exchange rate just now.";
const UNREACHABLE = "Pawket can't reach its data service right now. Try again in a moment.";

/** The real sources: Supabase for the user's settings, CoinGecko for rates, the devnet RPC for the pockets. */
export function realDeps(): Deps {
  const cg = createCoinGecko();
  return {
    reader: defaultReader(),
    now: () => new Date(),
    wallet: getWalletAddress,
    profile: getProfile,
    tags: listActivityTags,
    invoices: listInvoices,
    user: async () => {
      try {
        const { data, error } = await (await supabaseServer()).auth.getUser();
        if (error || !data.user) return fail(error && authUnreachable(error) ? UNREACHABLE : SIGNED_OUT);
        const m = data.user.user_metadata as Record<string, unknown> | null;
        const name = ["full_name", "name"].map((k) => m?.[k]).find((v): v is string => typeof v === "string" && v.trim() !== "");
        return ok({ name: name?.trim() ?? null, email: data.user.email ?? "", createdAt: data.user.created_at ?? null });
      } catch {
        return fail(UNREACHABLE);
      }
    },
    rate: async (currency) => {
      const r = await getRates(currency, cg);
      return r.ok ? ok(r.data.rate) : fail(RATE_DOWN);
    },
    historicalRate: async (currency, atMs) => {
      try {
        const r = await cg.historicalPrice("usd-coin", currency.toLowerCase(), atMs);
        return r.ok ? r.data.value.price : null;
      } catch {
        return null;
      }
    },
  };
}
