// Adversary wallet round 75.
//
// Defect: Codex round 7 raised a scam row's symbol cap from 12 to 60 "so the text a reason cites is on the card", but a
// card that is not a scam (unknown) still cuts its symbol at 12, so the text its reason cites is not on the card.
// Rule (apps/web/src/lib/live/AGENTS.md, Code Review Rules, first line of the "card" bullet and the task's rule list):
// "the text a reason cites is on the card". The reason "This token's name looks like a website. Verify the token..." is
// given for a symbol shaped like a web address, and the card shows only its first 12 characters, so the address (its
// top-level domain) is not on the card: the holder is told a name looks like a website and cannot see which text.
import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const send = <T>(v: T) => ({ send: async () => v });
function rpcFor(mintInfo: Record<string, unknown>): SolanaRpc {
  const fake = {
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({
        value:
          filter.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }]
            : [],
      }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: mintInfo } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  };
  return fake as unknown as SolanaRpc;
}
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const cg = () => {
  const f: FetchLike = async (url) => (url.includes("/simple/price") ? reply(500, {}) : reply(404, {}));
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
};
const card = async (name: string, symbol: string) => {
  const r = await checkWallet(OWNER, {
    currency: "NGN",
    network: "devnet",
    rpc: rpcFor({ mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { mint: JUP, name, symbol } }] }),
    cg: cg(),
  });
  if (!r.ok) throw new Error("check failed");
  return r.data.tokens[0]!;
};

describe("adversary r75: the text a reason cites is on every card, not only a scam's", () => {
  it("a website-shaped symbol on an unknown card keeps its address", async () => {
    const t = await card("Fine Coin", "wallet-rewards.xyz");
    expect(t.status).toBe("unknown");
    expect(t.reasons?.join(" ")).toContain("looks like a website");
    // the cited text is the address in the symbol: its end must be on the card
    expect(t.symbol).toBe("wallet-rewards.xyz");
  });
});
