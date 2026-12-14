import { describe, expect, it } from "vitest";
import { USDC_MINT, TETHER_USDT_MINT, tokenVerdict, type CoinGeckoView, type VerdictInput } from "../src/lib/live/verdict";

const liquid: CoinGeckoView = { state: "data", coinId: "some", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 };
const base: VerdictInput = {
  mint: "So1anaTestMint111111111111111111111111111111",
  network: "mainnet",
  claimedName: "Some Token",
  claimedSymbol: "SOME",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: liquid,
  // (setup, changed with the 8 Dec decision: "known" needs CoinGecko's listing for this exact mint)
  listing: { state: "match", coinId: "x" },
};

describe("tokenVerdict", () => {
  it("verifies the pockets' USDC mint on each network (Pawket test dollars on devnet)", () => {
    expect(tokenVerdict({ ...base, mint: USDC_MINT.mainnet }).status).toBe("verified");
    expect(tokenVerdict({ ...base, network: "devnet", mint: USDC_MINT.devnet }).status).toBe("verified");
    // the devnet mint is not USDC on mainnet
    expect(tokenVerdict({ ...base, mint: USDC_MINT.devnet }).status).not.toBe("verified");
  });

  it("flags fake USDC: right symbol, wrong mint", () => {
    const v = tokenVerdict({ ...base, claimedName: "USD Coin", claimedSymbol: "USDC" });
    expect(v.status).toBe("scam");
    expect(v.reasons[0]).toMatch(/different mint/);
  });

  it("flags a name that is a link", () => {
    expect(tokenVerdict({ ...base, claimedName: "Claim 500 SOL at sol-rewards.click" }).status).toBe("scam");
  });

  it("calls a renounced, liquid token known", () => {
    expect(tokenVerdict(base).status).toBe("known");
    expect(tokenVerdict({ ...base, mintAuthority: "no", freezeAuthority: "no" }).status).toBe("known");
  });

  it("does not call a token with an active freeze authority known", () => {
    const v = tokenVerdict({ ...base, freezeAuthority: "FrZ1111111111111111111111111111111111111111" });
    expect(v.status).toBe("unknown");
    expect(v.reasons.join(" ")).toMatch(/freeze/);
  });

  it("flags a honeypot", () => {
    const v = tokenVerdict({ ...base, coingecko: { ...liquid, isHoneypot: true } as CoinGeckoView });
    expect(v.status).toBe("scam");
    expect(v.reasons[0]).toMatch(/honeypot/);
  });

  it("is unknown with no data, and says why", () => {
    const v = tokenVerdict({ ...base, coingecko: { state: "no-data", why: "not-covered" } });
    expect(v.status).toBe("unknown");
    expect(v.reasons[0]).toMatch(/mainnet/);
  });

  it("is unknown when a renounced token has no liquidity", () => {
    const v = tokenVerdict({ ...base, coingecko: { state: "data", coinId: null, isHoneypot: false, gtVerified: false, liquidityUsd: 40 } });
    expect(v.status).toBe("unknown");
  });

  it("is unknown when authorities could not be read", () => {
    expect(tokenVerdict({ ...base, mintAuthority: undefined }).status).toBe("unknown");
  });
});

describe("tokenVerdict: USDT and the approved wording", () => {
  it("verifies Tether's USDT by its mint, even with its freeze authority", () => {
    const v = tokenVerdict({ ...base, mint: TETHER_USDT_MINT.mainnet!, claimedSymbol: "USDT", freezeAuthority: "Q6XprfkF8RQQKoQVG33xT88H7wi8Uk1B1CC7YAs69Gi" });
    expect(v.status).toBe("verified");
  });

  it("flags fake USDT, and uses the approved headline for each kind of scam", () => {
    expect(tokenVerdict({ ...base, claimedSymbol: "USDT" }).line).toBe("Looks like USDT, but it isn’t Tether’s.");
    expect(tokenVerdict({ ...base, claimedSymbol: "USDC" }).line).toBe("Looks like USDC, but it isn’t Circle’s.");
    expect(tokenVerdict({ ...base, claimedName: "Claim 500 SOL at sol-rewards.click" }).line).toBe("Its name is a link: a common trick to empty wallets.");
    // a claim with no link is told as it is (adversary wallet r39 suspicion: "Claim" was called a link)
    expect(tokenVerdict({ ...base, claimedName: "Claim" }).line).toBe("Its name tells you to claim something: a common trick to empty wallets.");
    expect(tokenVerdict({ ...base, claimedName: "Free Airdrop" }).reasons).toContain("The name tells you to claim something or announces an airdrop");
  });
});
